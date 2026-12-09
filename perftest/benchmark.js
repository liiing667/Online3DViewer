/*
 * End-to-end benchmark of the STEP load pipeline that runs in plain Node.
 *
 * The occt-import-js WASM worker cannot be executed here (no browser, no
 * network to fetch the wasm), so a synthetic occt result of identical shape
 * is generated instead. Everything after the worker boundary is the real
 * production code:
 *
 *   stage 1: ImporterOcct.ImportResultJson  (occt json -> OV model)
 *   stage 2: FinalizeModel                  (normals, materials, nodes)
 *   stage 3: ConvertModelToThreeObject      (OV model -> three.js object)
 *
 * The three.js conversion requires a THREE namespace. In the browser the
 * engine imports three 0.176; locally only three 0.129 is cached, but the
 * APIs used by threeconverter (BufferGeometry, Float32BufferAttribute,
 * materials, Object3D) are identical across those versions.
 */

import * as THREE from 'three';

import { Model } from '../source/engine/model/model.js';
import { FinalizeModel } from '../source/engine/model/modelfinalization.js';
import { RGBColor } from '../source/engine/model/color.js';
import { ConvertModelToThreeObject, ModelToThreeConversionParams, ModelToThreeConversionOutput } from '../source/engine/threejs/threeconverter.js';
import { OcctFixtureGenerator, FixtureStats } from './occtfixture.js';

// Replicates ImporterOcct.ImportResultJson + ImportNode + ImportMesh using
// the production modules directly.
import { ImporterOcct } from '../source/engine/import/importerocct.js';

function now ()
{
    return performance.now ();
}

function mb (bytes)
{
    return (bytes / (1024 * 1024)).toFixed (1) + ' MiB';
}

class MeasuredImporter extends ImporterOcct
{
    constructor ()
    {
        super ();
        this.name = 'benchmark.stp';
        this.extension = 'step';
        this.model = new Model ();
    }

    Run (resultContent)
    {
        this.ImportResultJson (resultContent, () => {});
        return this.model;
    }
}

function RunOnce (fixture, label)
{
    return new Promise ((resolve) => {
    let timings = {};
    let t0 = now ();

    let importer = new MeasuredImporter ();
    let model = importer.Run (fixture);
    let t1 = now ();
    timings.occtToModel = t1 - t0;

    FinalizeModel (model, {
        defaultLineMaterialColor : new RGBColor (100, 100, 100),
        defaultMaterialColor : new RGBColor (200, 200, 200)
    });
    let t2 = now ();
    timings.finalize = t2 - t1;

    let params = new ModelToThreeConversionParams ();
    let output = new ModelToThreeConversionOutput ();
    let threeObject = null;
    ConvertModelToThreeObject (model, params, output, {
        onTextureLoaded : () => {},
        onModelLoaded : (obj) => {
            threeObject = obj;
            let t3 = now ();
            timings.toThree = t3 - t2;
            timings.total = t3 - t0;

            let meshCount = 0;
            let lineCount = 0;
            threeObject.traverse ((o) => {
                if (o.isMesh) {
                    meshCount += 1;
                }
                if (o.isLineSegments) {
                    lineCount += 1;
                }
            });

            let result = {
                label : label,
                timings : timings,
                modelMeshes : model.MeshCount (),
                modelMaterials : model.MaterialCount (),
                threeMeshes : meshCount,
                threeLines : lineCount
            };

            if (global.gc) {
                result.rssAfter = process.memoryUsage ().rss;
            }
            resolve (result);
        }
    });
    });
}

function PrintResult (r)
{
    console.log ('[' + r.label + ']');
    console.log ('  occt->model : ' + r.timings.occtToModel.toFixed (1) + ' ms');
    console.log ('  finalize    : ' + r.timings.finalize.toFixed (1) + ' ms');
    console.log ('  ->three     : ' + r.timings.toThree.toFixed (1) + ' ms');
    console.log ('  TOTAL       : ' + r.timings.total.toFixed (1) + ' ms');
    console.log ('  meshes=' + r.modelMeshes + ' materials=' + r.modelMaterials +
        ' threeMesh=' + r.threeMeshes + ' threeLine=' + r.threeLines);
    if (r.rssAfter) {
        console.log ('  rss after   : ' + mb (r.rssAfter));
    }
}

async function main ()
{
    let fixtureParams = {
        partCount : 100,
        surfacesPerPart : 35,
        gridSize : 8
    };
    let generator = new OcctFixtureGenerator (fixtureParams);
    let fixture = generator.Generate ();
    let stats = FixtureStats (fixture);
    console.log ('Fixture: ' + JSON.stringify (stats));
    console.log ('THREE version: ' + THREE.REVISION);
    console.log ();

    let baselineRss = process.memoryUsage ().rss;
    console.log ('RSS baseline: ' + mb (baselineRss));

    // Warm up (JIT, shape caches).
    await RunOnce (fixture, 'warmup');
    if (global.gc) {
        global.gc ();
    }

    let runs = [];
    let runCount = 5;
    for (let i = 0; i < runCount; i++) {
        if (global.gc) {
            global.gc ();
        }
        let r = await RunOnce (fixture, 'run-' + i);
        runs.push (r);
        PrintResult (r);
    }

    let avg = {};
    for (let key of Object.keys (runs[0].timings)) {
        avg[key] = runs.reduce ((s, r) => s + r.timings[key], 0) / runs.length;
    }
    console.log ();
    console.log ('AVERAGE over ' + runCount + ' runs:');
    for (let [key, value] of Object.entries (avg)) {
        console.log ('  ' + key.padEnd (12) + ': ' + value.toFixed (1) + ' ms');
    }
}

main ();
