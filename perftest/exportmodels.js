/*
 * Shared model builders for the reference (original) and optimized occt
 * import paths. Kept separate so benchmark, correctness and export checks use
 * exactly the same construction logic.
 */

import { Model } from '../source/engine/model/model.js';
import { Node } from '../source/engine/model/node.js';
import { RGBColorFromFloatComponents } from '../source/engine/model/color.js';
import { ConvertThreeGeometryToMesh } from '../source/engine/threejs/threeutils.js';
import { ColorToMaterialConverter } from '../source/engine/import/importerutils.js';
import { ImporterOcct } from '../source/engine/import/importerocct.js';

export function BuildReferenceModel (fixture)
{
    let model = new Model ();
    let colorToMaterial = new ColorToMaterialConverter (model);

    function ImportMesh (occtMesh)
    {
        let materialIndex = null;
        if (occtMesh.color) {
            let color = RGBColorFromFloatComponents (occtMesh.color[0], occtMesh.color[1], occtMesh.color[2]);
            materialIndex = colorToMaterial.GetMaterialIndex (color.r, color.g, color.b, null);
        }
        let mesh = ConvertThreeGeometryToMesh (occtMesh, materialIndex, null);
        if (occtMesh.name) {
            mesh.SetName (occtMesh.name);
        }
        for (let brepFace of occtMesh.brep_faces) {
            if (brepFace.color === null) {
                continue;
            }
            let faceColor = RGBColorFromFloatComponents (brepFace.color[0], brepFace.color[1], brepFace.color[2]);
            let faceMaterialIndex = colorToMaterial.GetMaterialIndex (faceColor.r, faceColor.g, faceColor.b, null);
            for (let i = brepFace.first; i <= brepFace.last; i++) {
                let triangle = mesh.GetTriangle (i);
                triangle.SetMaterial (faceMaterialIndex);
            }
        }
        return mesh;
    }

    function ImportNode (occtNode, parentNode)
    {
        for (let nodeMeshIndex of occtNode.meshes) {
            let occtMesh = fixture.meshes[nodeMeshIndex];
            let mesh = ImportMesh (occtMesh);
            let meshIndex = model.AddMesh (mesh);
            parentNode.AddMeshIndex (meshIndex);
        }
        for (let childOcctNode of occtNode.children) {
            let childNode = new Node ();
            childNode.SetName (childOcctNode.name);
            parentNode.AddChildNode (childNode);
            ImportNode (childOcctNode, childNode);
        }
    }

    ImportNode (fixture.root, model.GetRootNode ());
    return model;
}

export function BuildFastModel (fixture)
{
    let importer = new ImporterOcct ();
    importer.name = 'fast.stp';
    importer.extension = 'step';
    importer.model = new Model ();
    importer.ImportResultJson (fixture, () => {});
    return importer.model;
}
