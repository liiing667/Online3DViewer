import { Direction } from '../geometry/geometry.js';
import { Node } from '../model/node.js';
import { RGBColorFromFloatComponents } from '../model/color.js';
import { Mesh } from '../model/mesh.js';
import { ImporterBase } from './importerbase.js';
import { ColorToMaterialConverter, CreateOcctWorker } from './importerutils.js';
import { Unit } from '../model/unit.js';
import { Loc } from '../core/localization.js';

export class ImporterOcct extends ImporterBase
{
    constructor ()
    {
        super ();
		this.worker = null;
    }

    CanImportExtension (extension)
    {
        return extension === 'stp' || extension === 'step' || extension === 'igs' || extension === 'iges' || extension === 'brp' || extension === 'brep';
    }

    GetUpDirection ()
    {
        return Direction.Y;
    }

	ClearContent ()
	{
        if (this.worker !== null) {
            this.worker.terminate ();
            this.worker = null;
        }
	}

    ResetContent ()
    {
        this.worker = null;
    }

    ImportContent (fileContent, onFinish)
    {
        CreateOcctWorker ().then ((worker) => {
            this.worker = worker;
            this.worker.addEventListener ('message', (ev) => {
                this.ImportResultJson (ev.data, onFinish);
            });
            this.worker.addEventListener ('error', (ev) => {
                this.SetError (Loc ('Failed to load occt-import-js.'));
                onFinish ();
            });

            let format = null;
            if (this.extension === 'stp' || this.extension === 'step') {
                format = 'step';
            } else if (this.extension === 'igs' || this.extension === 'iges') {
                format = 'iges';
            } else if (this.extension === 'brp' || this.extension === 'brep') {
                format = 'brep';
            } else {
                onFinish ();
                return;
            }

            if (format === 'step' || format === 'iges') {
                this.model.SetUnit (Unit.Millimeter);
            }

            let params = {
                linearUnit: 'millimeter',
                linearDeflectionType: 'bounding_box_ratio',
                linearDeflection: 0.001,
                angularDeflection: 0.5
            };
            let fileBuffer = new Uint8Array (fileContent);
            this.worker.postMessage ({
                format : format,
                buffer : fileBuffer,
                params : params
            });
        }).catch (() => {
            this.SetError (Loc ('Failed to load occt-import-js.'));
            onFinish ();
        });
    }

	ImportResultJson (resultContent, onFinish)
	{
        if (!resultContent.success) {
            onFinish ();
            return;
        }
        let colorToMaterial = new ColorToMaterialConverter (this.model);
        let rootNode = this.model.GetRootNode ();
        this.ImportNode (resultContent, resultContent.root, rootNode, colorToMaterial);
        onFinish ();
	}

    ImportNode (resultContent, occtNode, parentNode, colorToMaterial)
    {
        for (let nodeMeshIndex of occtNode.meshes) {
            let occtMesh = resultContent.meshes[nodeMeshIndex];
            let mesh = this.ImportMesh (occtMesh, colorToMaterial);
            let meshIndex = this.model.AddMesh (mesh);
            parentNode.AddMeshIndex (meshIndex);
        }
        for (let childOcctNode of occtNode.children) {
            let childNode = new Node ();
            childNode.SetName (childOcctNode.name);
            parentNode.AddChildNode (childNode);
            this.ImportNode (resultContent, childOcctNode, childNode, colorToMaterial);
        }
    }

    ImportMesh (occtMesh, colorToMaterial)
    {
        let materialIndex = null;
        if (occtMesh.color) {
            let color = RGBColorFromFloatComponents (occtMesh.color[0], occtMesh.color[1], occtMesh.color[2]);
            materialIndex = colorToMaterial.GetMaterialIndex (color.r, color.g, color.b, null);
        }
        let mesh = this.ConvertOcctMeshToMesh (occtMesh, materialIndex, colorToMaterial);
        return mesh;
    }

    ConvertOcctMeshToMesh (occtMesh, baseMaterialIndex, colorToMaterial)
    {
        let positionAttribute = occtMesh.attributes.position;
        let normalAttribute = occtMesh.attributes.normal;
        let colorAttribute = occtMesh.attributes.color;

        let vertexCount = positionAttribute.array.length / positionAttribute.itemSize;
        let sourceIndexArray = occtMesh.index ? occtMesh.index.array : null;
        let triangleCount = sourceIndexArray !== null ? sourceIndexArray.length / 3 : vertexCount / 3;

        // Single allocation per stream; occt already gives flat typed arrays.
        // Preserve the source precision (Float64 stays Float64) so tessellation
        // quality is never reduced relative to the original import.
        let vertexBuffer = this.CreateComponentBuffer (positionAttribute.array, vertexCount, 3);
        let normalBuffer = normalAttribute ? this.CreateComponentBuffer (normalAttribute.array, vertexCount, 3) : null;
        let vertexColorBuffer = colorAttribute ? this.CreateComponentBuffer (colorAttribute.array, vertexCount, 3) : null;
        let indexBuffer = this.CopyIndexBuffer (sourceIndexArray, triangleCount * 3);
        let materialBuffer = new Int32Array (triangleCount);
        materialBuffer.fill (baseMaterialIndex !== null ? baseMaterialIndex : -1);

        this.CopyComponentStream (positionAttribute.array, positionAttribute.itemSize, 3, vertexBuffer);
        if (normalBuffer !== null) {
            this.CopyComponentStream (normalAttribute.array, normalAttribute.itemSize, 3, normalBuffer);
        }
        if (vertexColorBuffer !== null) {
            this.CopyComponentStream (colorAttribute.array, colorAttribute.itemSize, 3, vertexColorBuffer);
        }

        // B-rep face colors override the mesh-level material for their
        // triangle ranges. Every face still exists; only its material slot is
        // rewritten, exactly like the original per-triangle loop.
        if (occtMesh.brep_faces) {
            for (let brepFace of occtMesh.brep_faces) {
                if (brepFace.color === null) {
                    continue;
                }
                let faceColor = RGBColorFromFloatComponents (brepFace.color[0], brepFace.color[1], brepFace.color[2]);
                let faceMaterialIndex = colorToMaterial.GetMaterialIndex (faceColor.r, faceColor.g, faceColor.b, null);
                for (let i = brepFace.first; i <= brepFace.last; i++) {
                    materialBuffer[i] = faceMaterialIndex;
                }
            }
        }

        let mesh = new Mesh ();
        mesh.SetFastBuffers ({
            vertexBuffer : vertexBuffer,
            indexBuffer : indexBuffer,
            normalBuffer : normalBuffer,
            vertexColorBuffer : vertexColorBuffer,
            textureUVBuffer : null,
            triangleMaterialBuffer : materialBuffer
        });
        if (occtMesh.name) {
            mesh.SetName (occtMesh.name);
        }
        return mesh;
    }

    CopyComponentStream (sourceArray, sourceItemSize, targetItemSize, targetBuffer)
    {
        if (sourceItemSize === targetItemSize &&
            ((sourceArray instanceof Float32Array && targetBuffer instanceof Float32Array) ||
            (sourceArray instanceof Float64Array && targetBuffer instanceof Float64Array))) {
            targetBuffer.set (sourceArray);
            return;
        }
        let count = Math.min (sourceArray.length / sourceItemSize, targetBuffer.length / targetItemSize);
        for (let i = 0; i < count; i++) {
            let sourceOffset = i * sourceItemSize;
            let targetOffset = i * targetItemSize;
            let componentCount = Math.min (sourceItemSize, targetItemSize);
            for (let c = 0; c < componentCount; c++) {
                targetBuffer[targetOffset + c] = sourceArray[sourceOffset + c];
            }
        }
    }

    CopyIndexBuffer (sourceArray, length)
    {
        if (sourceArray === null) {
            let indexBuffer = new Uint32Array (length);
            for (let i = 0; i < length; i++) {
                indexBuffer[i] = i;
            }
            return indexBuffer;
        }
        if (sourceArray instanceof Uint32Array) {
            return sourceArray.slice ();
        }
        let indexBuffer = new Uint32Array (length);
        indexBuffer.set (sourceArray);
        return indexBuffer;
    }

    CreateComponentBuffer (sourceArray, elementCount, itemSize)
    {
        if (sourceArray instanceof Float64Array) {
            return new Float64Array (elementCount * itemSize);
        }
        return new Float32Array (elementCount * itemSize);
    }
}
