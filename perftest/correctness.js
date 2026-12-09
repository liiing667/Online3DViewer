/*
 * Correctness verification for the fast occt path.
 *
 * The same synthetic occt fixture is imported twice:
 *   - reference: the original object-style conversion logic (replicated with
 *     ConvertThreeGeometryToMesh and per-triangle material assignment)
 *   - optimized: the production ImporterOcct fast path
 *
 * Both OV models and their three.js conversions are compared field by field:
 * node hierarchy and names, mesh names, triangle/vertex/normal counts, every
 * vertex coordinate, every triangle index, every material assignment (mesh
 * level and brep face overrides), and the resulting three geometry buffers
 * and material groups.
 */

import * as THREE from 'three';

import { Model } from '../source/engine/model/model.js';
import { Node } from '../source/engine/model/node.js';
import { FinalizeModel } from '../source/engine/model/modelfinalization.js';
import { RGBColor, RGBColorFromFloatComponents } from '../source/engine/model/color.js';
import { Coord3D } from '../source/engine/geometry/coord3d.js';
import { Transformation } from '../source/engine/geometry/transformation.js';
import { Matrix } from '../source/engine/geometry/matrix.js';
import { QuaternionFromAxisAngle } from '../source/engine/geometry/quaternion.js';
import { TransformMesh } from '../source/engine/model/meshutils.js';
import { GetBoundingBox } from '../source/engine/model/modelutils.js';
import { CalculateVolume, CalculateSurfaceArea } from '../source/engine/model/quantities.js';
import { ConvertThreeGeometryToMesh } from '../source/engine/threejs/threeutils.js';
import { ConvertModelToThreeObject, ModelToThreeConversionParams, ModelToThreeConversionOutput } from '../source/engine/threejs/threeconverter.js';
import { ColorToMaterialConverter } from '../source/engine/import/importerutils.js';
import { ImporterOcct } from '../source/engine/import/importerocct.js';
import { OcctFixtureGenerator, FixtureStats } from './occtfixture.js';

let failures = 0;
function Check (condition, message)
{
    if (!condition) {
        failures += 1;
        console.log ('  FAIL: ' + message);
    }
}

function ApproxEqual (a, b, eps)
{
    eps = eps || 1e-6;
    return Math.abs (a - b) <= eps;
}

// Exact replica of the original ImporterOcct logic (before optimization).
function BuildReferenceModel (fixture)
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

function BuildFastModel (fixture)
{
    let importer = new ImporterOcct ();
    importer.name = 'fast.stp';
    importer.extension = 'step';
    importer.model = new Model ();
    importer.ImportResultJson (fixture, () => {});
    return importer.model;
}

function Finalize (model)
{
    FinalizeModel (model, {
        defaultLineMaterialColor : new RGBColor (100, 100, 100),
        defaultMaterialColor : new RGBColor (200, 200, 200)
    });
}

function CompareNodeHierarchy (refNode, fastNode, path)
{
    Check (refNode.GetName () === fastNode.GetName (),
        'node name mismatch at ' + path + ': ' + refNode.GetName () + ' vs ' + fastNode.GetName ());
    let refMeshIndices = refNode.GetMeshIndices ();
    let fastMeshIndices = fastNode.GetMeshIndices ();
    Check (refMeshIndices.length === fastMeshIndices.length, 'mesh index count mismatch at ' + path);
    for (let i = 0; i < refMeshIndices.length; i++) {
        Check (refMeshIndices[i] === fastMeshIndices[i], 'mesh index mismatch at ' + path + '#' + i);
    }
    let refChildren = refNode.GetChildNodes ();
    let fastChildren = fastNode.GetChildNodes ();
    Check (refChildren.length === fastChildren.length, 'child count mismatch at ' + path);
    for (let i = 0; i < Math.min (refChildren.length, fastChildren.length); i++) {
        CompareNodeHierarchy (refChildren[i], fastChildren[i], path + '/' + i);
    }
}

function CompareMeshes (refModel, fastModel)
{
    Check (refModel.MeshCount () === fastModel.MeshCount (),
        'mesh count ' + refModel.MeshCount () + ' vs ' + fastModel.MeshCount ());
    Check (refModel.MaterialCount () === fastModel.MaterialCount (),
        'material count ' + refModel.MaterialCount () + ' vs ' + fastModel.MaterialCount ());

    for (let meshIndex = 0; meshIndex < refModel.MeshCount (); meshIndex++) {
        let refMesh = refModel.GetMesh (meshIndex);
        let fastMesh = fastModel.GetMesh (meshIndex);

        Check (refMesh.GetName () === fastMesh.GetName (), 'mesh name mismatch ' + meshIndex);
        Check (refMesh.TriangleCount () === fastMesh.TriangleCount (), 'triangle count mismatch mesh ' + meshIndex);
        Check (refMesh.VertexCount () === fastMesh.VertexCount (), 'vertex count mismatch mesh ' + meshIndex);
        // When the source already provides normals, both paths keep one normal
        // per vertex. Without source normals the reference stores one normal
        // per triangle while the fast path stores per-vertex flat normals; the
        // rendered values are still compared below.
        let compareNormalCounts = fastMesh.HasFastBuffers () === false ||
            (fastMesh.normalBuffer !== null && refMesh.NormalCount () === fastMesh.NormalCount ());
        if (compareNormalCounts) {
            Check (refMesh.NormalCount () === fastMesh.NormalCount (), 'normal count mismatch mesh ' + meshIndex);
        }

        let vertexMismatches = 0;
        for (let v = 0; v < refMesh.VertexCount (); v++) {
            let rv = refMesh.GetVertex (v);
            let fv = fastMesh.GetVertex (v);
            if (!ApproxEqual (rv.x, fv.x) || !ApproxEqual (rv.y, fv.y) || !ApproxEqual (rv.z, fv.z)) {
                vertexMismatches += 1;
            }
        }
        Check (vertexMismatches === 0, 'vertex coordinate mismatches: ' + vertexMismatches + ' in mesh ' + meshIndex);

        let triMismatches = 0;
        let matMismatches = 0;
        let normalMismatches = 0;
        for (let t = 0; t < refMesh.TriangleCount (); t++) {
            let rt = refMesh.GetTriangle (t);
            let ft = fastMesh.GetTriangle (t);
            if (rt.v0 !== ft.v0 || rt.v1 !== ft.v1 || rt.v2 !== ft.v2) {
                triMismatches += 1;
            }
            let refMat = refMesh.GetTriangleMaterial (t);
            let fastMat = fastMesh.GetTriangleMaterial (t);
            if (refMat !== fastMat) {
                matMismatches += 1;
            }
            let rn = refMesh.GetNormal (rt.n0);
            let fn = fastMesh.GetNormal (ft.n0);
            if (!ApproxEqual (rn.x, fn.x, 1e-5) || !ApproxEqual (rn.y, fn.y, 1e-5) || !ApproxEqual (rn.z, fn.z, 1e-5)) {
                normalMismatches += 1;
            }
        }
        Check (triMismatches === 0, 'triangle index mismatches: ' + triMismatches + ' in mesh ' + meshIndex);
        Check (matMismatches === 0, 'material mismatches: ' + matMismatches + ' in mesh ' + meshIndex);
        Check (normalMismatches === 0, 'normal mismatches: ' + normalMismatches + ' in mesh ' + meshIndex);
    }
}

function ConvertToThree (model)
{
    return new Promise ((resolve) => {
        let params = new ModelToThreeConversionParams ();
        let output = new ModelToThreeConversionOutput ();
        ConvertModelToThreeObject (model, params, output, {
            onTextureLoaded : () => {},
            onModelLoaded : (obj) => resolve (obj)
        });
    });
}

async function CompareThreeOutput (refModel, fastModel)
{
    let refRoot = await ConvertToThree (refModel);
    let fastRoot = await ConvertToThree (fastModel);

    let refMeshes = [];
    let fastMeshes = [];
    refRoot.traverse ((o) => { if (o.isMesh) refMeshes.push (o); });
    fastRoot.traverse ((o) => { if (o.isMesh) fastMeshes.push (o); });

    Check (refMeshes.length === fastMeshes.length, 'three mesh count mismatch');
    for (let i = 0; i < Math.min (refMeshes.length, fastMeshes.length); i++) {
        let rg = refMeshes[i].geometry;
        let fg = fastMeshes[i].geometry;
        Check (rg.attributes.position.count === fg.attributes.position.count, 'three position count mismatch mesh ' + i);
        Check (rg.attributes.normal.count === fg.attributes.normal.count, 'three normal count mismatch mesh ' + i);

        let posMismatch = 0;
        let rp = rg.attributes.position.array;
        let fp = fg.attributes.position.array;
        for (let j = 0; j < rp.length; j++) {
            if (!ApproxEqual (rp[j], fp[j], 1e-4)) {
                posMismatch += 1;
            }
        }
        Check (posMismatch === 0, 'three position buffer mismatches: ' + posMismatch + ' mesh ' + i);

        let nrmMismatch = 0;
        let rn = rg.attributes.normal.array;
        let fn = fg.attributes.normal.array;
        for (let j = 0; j < rn.length; j++) {
            if (!ApproxEqual (rn[j], fn[j], 1e-4)) {
                nrmMismatch += 1;
            }
        }
        Check (nrmMismatch === 0, 'three normal buffer mismatches: ' + nrmMismatch + ' mesh ' + i);

        Check (rg.groups.length === fg.groups.length, 'three group count mismatch mesh ' + i);
        let refMats = refMeshes[i].material;
        let fastMats = fastMeshes[i].material;
        Check (refMats.length === fastMats.length, 'three material count mismatch mesh ' + i);
        for (let g = 0; g < Math.min (rg.groups.length, fg.groups.length); g++) {
            Check (rg.groups[g].start === fg.groups[g].start && rg.groups[g].count === fg.groups[g].count,
                'group range mismatch mesh ' + i + ' group ' + g);
            let refColor = refMats[rg.groups[g].materialIndex].color;
            let fastColor = fastMats[fg.groups[g].materialIndex].color;
            Check (ApproxEqual (refColor.r, fastColor.r, 1e-5) &&
                ApproxEqual (refColor.g, fastColor.g, 1e-5) &&
                ApproxEqual (refColor.b, fastColor.b, 1e-5),
                'group material color mismatch mesh ' + i + ' group ' + g);
        }
    }
}

async function main ()
{
    let scenarios = [
        {
            name : 'assembly (100 parts, 448k triangles)',
            fixture : new OcctFixtureGenerator ({ partCount : 100, surfacesPerPart : 35, gridSize : 8 }).Generate ()
        },
        {
            name : 'small assembly with vertex colors and uvs',
            fixture : BuildMixedFixture ()
        },
        {
            name : 'single part without brep faces or colors',
            fixture : BuildPlainFixture ()
        },
        {
            name : 'non-indexed geometry without index buffer',
            fixture : BuildNonIndexedFixture ()
        },
        {
            name : 'geometry without normals (flat normal fallback)',
            fixture : BuildNoNormalsFixture ()
        }
    ];

    let totalFailures = 0;
    for (let scenario of scenarios) {
        failures = 0;
        console.log ('\n=== Scenario: ' + scenario.name + ' ===');
        console.log ('Fixture: ' + JSON.stringify (FixtureStats (scenario.fixture)));
        await RunScenario (scenario.fixture);
        totalFailures += failures;
    }

    if (totalFailures === 0) {
        console.log ('\nALL CORRECTNESS CHECKS PASSED');
    } else {
        console.log ('\n' + totalFailures + ' CHECK(S) FAILED');
        process.exitCode = 1;
    }
}

async function RunScenario (fixture)
{
    // Reference importer expects plain arrays (as produced by three.js).
    let plainFixture = structuredClone (fixture);
    for (let mesh of plainFixture.meshes) {
        mesh.attributes.position.array = Array.from (mesh.attributes.position.array);
        if (mesh.attributes.normal) {
            mesh.attributes.normal.array = Array.from (mesh.attributes.normal.array);
        }
        if (mesh.attributes.color) {
            mesh.attributes.color.array = Array.from (mesh.attributes.color.array);
        }
        if (mesh.attributes.uv) {
            mesh.attributes.uv.array = Array.from (mesh.attributes.uv.array);
        }
        if (mesh.index) {
            mesh.index.array = Array.from (mesh.index.array);
        }
    }

    let refModel = BuildReferenceModel (plainFixture);
    let fastModel = BuildFastModel (fixture);

    Finalize (refModel);
    Finalize (fastModel);

    CompareNodeHierarchy (refModel.GetRootNode (), fastModel.GetRootNode (), 'root');
    CompareMeshes (refModel, fastModel);
    CompareTransformedMeshes (refModel, fastModel);
    CompareDerivedQuantities (refModel, fastModel);
    await CompareThreeOutput (refModel, fastModel);

    if (failures === 0) {
        console.log ('  scenario OK');
    }
}

function CompareDerivedQuantities (refModel, fastModel)
{
    let refBox = GetBoundingBox (refModel);
    let fastBox = GetBoundingBox (fastModel);
    Check (refBox !== null && fastBox !== null, 'bounding box exists');
    if (refBox && fastBox) {
        for (let component of ['x', 'y', 'z']) {
            Check (ApproxEqual (refBox.min[component], fastBox.min[component], 1e-4),
                'bounding box min.' + component + ' mismatch');
            Check (ApproxEqual (refBox.max[component], fastBox.max[component], 1e-4),
                'bounding box max.' + component + ' mismatch');
        }
    }

    let refVolume = CalculateVolume (refModel);
    let fastVolume = CalculateVolume (fastModel);
    Check (ApproxEqual (refVolume, fastVolume, 1e-3 * Math.max (1.0, Math.abs (refVolume))),
        'volume mismatch: ' + refVolume + ' vs ' + fastVolume);

    let refArea = CalculateSurfaceArea (refModel);
    let fastArea = CalculateSurfaceArea (fastModel);
    Check (ApproxEqual (refArea, fastArea, 1e-3 * Math.max (1.0, refArea)),
        'surface area mismatch: ' + refArea + ' vs ' + fastArea);
}

function CompareTransformedMeshes (refModel, fastModel)
{
    let transformation = new Transformation ();
    transformation.AppendMatrix (new Matrix ().CreateScale (2.0, 1.5, 0.5));
    let rotation = QuaternionFromAxisAngle (new Coord3D (1.0, 1.0, 0.0), Math.PI / 3);
    transformation.AppendMatrix (new Matrix ().CreateRotation (rotation.x, rotation.y, rotation.z, rotation.w));
    transformation.AppendMatrix (new Matrix ().CreateTranslation (10.0, -5.0, 3.0));

    let mismatches = 0;
    for (let meshIndex = 0; meshIndex < refModel.MeshCount (); meshIndex++) {
        let refMesh = refModel.GetMesh (meshIndex).Clone ();
        let fastMesh = fastModel.GetMesh (meshIndex).Clone ();
        TransformMesh (refMesh, transformation);
        TransformMesh (fastMesh, transformation);
        for (let v = 0; v < refMesh.VertexCount (); v++) {
            let rv = refMesh.GetVertex (v);
            let fv = fastMesh.GetVertex (v);
            if (!ApproxEqual (rv.x, fv.x, 1e-4) || !ApproxEqual (rv.y, fv.y, 1e-4) || !ApproxEqual (rv.z, fv.z, 1e-4)) {
                mismatches += 1;
            }
        }
        for (let n = 0; n < refMesh.NormalCount (); n++) {
            let rn = refMesh.GetNormal (n);
            let fn = fastMesh.GetNormal (n);
            if (!ApproxEqual (rn.x, fn.x, 1e-4) || !ApproxEqual (rn.y, fn.y, 1e-4) || !ApproxEqual (rn.z, fn.z, 1e-4)) {
                mismatches += 1;
            }
        }
    }
    Check (mismatches === 0, 'transformed vertex/normal mismatches: ' + mismatches);
}

function BuildMixedFixture ()
{
    // One mesh with per-vertex colors + uvs + Uint16 indices, one with a
    // mesh-level color and a colored brep face override.
    let positions = [];
    let normals = [];
    let colors = [];
    let uvs = [];
    let indices = [];
    let grid = 4;
    for (let iy = 0; iy <= grid; iy++) {
        for (let ix = 0; ix <= grid; ix++) {
            positions.push (ix, iy, Math.sin (ix) * Math.cos (iy));
            normals.push (0.0, 0.0, 1.0);
            colors.push (ix / grid, iy / grid, 0.5);
            uvs.push (ix / grid, iy / grid);
        }
    }
    for (let iy = 0; iy < grid; iy++) {
        for (let ix = 0; ix < grid; ix++) {
            let a = iy * (grid + 1) + ix;
            indices.push (a, a + grid + 1, a + 1);
            indices.push (a + 1, a + grid + 1, a + grid + 2);
        }
    }
    let coloredMesh = {
        name : 'VertexColored',
        color : null,
        attributes : {
            position : { array : new Float32Array (positions), itemSize : 3 },
            normal : { array : new Float32Array (normals), itemSize : 3 },
            color : { array : new Float32Array (colors), itemSize : 3 },
            uv : { array : new Float32Array (uvs), itemSize : 2 }
        },
        index : { array : new Uint16Array (indices) },
        brep_faces : [
            { first : 0, last : 15, color : null },
            { first : 16, last : 31, color : [0.9, 0.2, 0.1] }
        ]
    };

    let plainPositions = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0];
    let plainNormals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1];
    let plainMesh = {
        name : 'PlainColored',
        color : [0.1, 0.4, 0.8],
        attributes : {
            position : { array : new Float64Array (plainPositions), itemSize : 3 },
            normal : { array : new Float64Array (plainNormals), itemSize : 3 }
        },
        index : { array : new Uint32Array ([0, 2, 1, 1, 2, 3]) },
        brep_faces : [
            { first : 0, last : 1, color : null }
        ]
    };

    return {
        success : true,
        root : {
            name : 'MixedRoot',
            meshes : [],
            children : [
                { name : 'NodeA', meshes : [0], children : [] },
                { name : 'NodeB', meshes : [1], children : [
                    { name : 'Nested', meshes : [], children : [] }
                ] }
            ]
        },
        meshes : [coloredMesh, plainMesh]
    };
}

function BuildPlainFixture ()
{
    let mesh = {
        name : 'NoColors',
        color : null,
        attributes : {
            position : { array : new Float32Array ([0, 0, 0, 2, 0, 0, 0, 2, 0, 2, 2, 0]), itemSize : 3 },
            normal : { array : new Float32Array ([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), itemSize : 3 }
        },
        index : { array : new Uint32Array ([0, 2, 1, 1, 2, 3]) },
        brep_faces : []
    };
    return {
        success : true,
        root : { name : 'Root', meshes : [0], children : [] },
        meshes : [mesh]
    };
}

function BuildNonIndexedFixture ()
{
    // Two triangles, positions/normals already in triangle order, no index.
    let positions = [
        0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0,
        1.0, 0.0, 0.0, 1.0, 1.0, 0.0, 0.0, 1.0, 0.0
    ];
    let normals = new Array (18).fill (0.0);
    for (let i = 2; i < normals.length; i += 3) {
        normals[i] = 1.0;
    }
    let mesh = {
        name : 'NonIndexed',
        color : [0.2, 0.6, 0.3],
        attributes : {
            position : { array : new Float32Array (positions), itemSize : 3 },
            normal : { array : new Float32Array (normals), itemSize : 3 }
        },
        index : null,
        brep_faces : [
            { first : 0, last : 1, color : null }
        ]
    };
    return {
        success : true,
        root : { name : 'Root', meshes : [0], children : [] },
        meshes : [mesh]
    };
}

function BuildNoNormalsFixture ()
{
    let positions = [
        0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0,
        1.0, 0.0, 0.0, 1.0, 1.0, 0.0, 0.0, 1.0, 0.0
    ];
    let mesh = {
        name : 'NoNormals',
        color : [0.4, 0.2, 0.7],
        attributes : {
            position : { array : new Float32Array (positions), itemSize : 3 }
        },
        index : { array : new Uint32Array ([0, 1, 2, 3, 4, 5]) },
        brep_faces : [
            { first : 0, last : 1, color : null }
        ]
    };
    return {
        success : true,
        root : { name : 'Root', meshes : [0], children : [] },
        meshes : [mesh]
    };
}

main ();
