/*
 * Verifies that exporters produce identical output for a reference
 * object-style model and the optimized fast-buffer model built from the same
 * occt fixture. Covers OBJ, STL, glTF binary and PLY.
 */

import { Exporter } from '../source/engine/export/exporter.js';
import { ExporterSettings } from '../source/engine/export/exportermodel.js';
import { RGBColor } from '../source/engine/model/color.js';
import { FinalizeModel } from '../source/engine/model/modelfinalization.js';
import { FileFormat } from '../source/engine/io/fileutils.js';
import { OcctFixtureGenerator } from './occtfixture.js';
import { BuildReferenceModel, BuildFastModel } from './exportmodels.js';

let failures = 0;
function Check (condition, message)
{
    if (!condition) {
        failures += 1;
        console.log ('  FAIL: ' + message);
    }
}

function Finalize (model)
{
    FinalizeModel (model, {
        defaultLineMaterialColor : new RGBColor (100, 100, 100),
        defaultMaterialColor : new RGBColor (200, 200, 200)
    });
}

function RunExporter (model, format, extension)
{
    return new Promise ((resolve, reject) => {
        let exporter = new Exporter ();
        let settings = new ExporterSettings ();
        exporter.Export (model, settings, format, extension, {
            onSuccess : (files) => resolve (files),
            onError : () => reject (new Error ('export failed: ' + extension))
        });
    });
}

async function CompareFileSets (refFiles, fastFiles, label)
{
    Check (refFiles.length === fastFiles.length, label + ': file count ' + refFiles.length + ' vs ' + fastFiles.length);
    let refByName = new Map (refFiles.map ((f) => [f.GetName (), f]));
    let fastByName = new Map (fastFiles.map ((f) => [f.GetName (), f]));
    for (let [name, refFile] of refByName) {
        let fastFile = fastByName.get (name);
        Check (fastFile !== undefined, label + ': missing file ' + name);
        if (!fastFile) {
            continue;
        }
        let refView = new Uint8Array (refFile.content);
        let fastView = new Uint8Array (fastFile.content);
        Check (refView.length === fastView.length, label + '/' + name + ': binary length ' + refView.length + ' vs ' + fastView.length);
        let byteMismatch = 0;
        let length = Math.min (refView.length, fastView.length);
        for (let i = 0; i < length; i++) {
            if (refView[i] !== fastView[i]) {
                byteMismatch += 1;
            }
        }
        Check (byteMismatch === 0, label + '/' + name + ': ' + byteMismatch + ' byte mismatches');
    }
}

async function main ()
{
    let fixture = new OcctFixtureGenerator ({
        partCount : 12,
        surfacesPerPart : 8,
        gridSize : 5
    }).Generate ();

    let plainFixture = structuredClone (fixture);
    for (let mesh of plainFixture.meshes) {
        mesh.attributes.position.array = Array.from (mesh.attributes.position.array);
        mesh.attributes.normal.array = Array.from (mesh.attributes.normal.array);
        mesh.index.array = Array.from (mesh.index.array);
    }

    let refModel = BuildReferenceModel (plainFixture);
    let fastModel = BuildFastModel (fixture);
    Finalize (refModel);
    Finalize (fastModel);

    let exporters = [
        ['OBJ', FileFormat.Text, 'obj'],
        ['STL', FileFormat.Binary, 'stl'],
        ['glTF', FileFormat.Binary, 'glb'],
        ['PLY', FileFormat.Text, 'ply']
    ];

    for (let [label, format, extension] of exporters) {
        let refFiles = await RunExporter (refModel, format, extension);
        let fastFiles = await RunExporter (fastModel, format, extension);
        console.log ('Comparing ' + label + ' (' + refFiles.length + ' files)...');
        await CompareFileSets (refFiles, fastFiles, label);
    }

    if (failures === 0) {
        console.log ('ALL EXPORT CHECKS PASSED');
    } else {
        console.log (failures + ' EXPORT CHECK(S) FAILED');
        process.exitCode = 1;
    }
}

main ();
