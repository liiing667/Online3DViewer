/*
 * Memory comparison between the original object-style occt import and the
 * optimized fast-buffer import. Reports peak RSS (with forced GC before each
 * phase) and the retained heap size of the finished model + three object.
 */

import { FinalizeModel } from '../source/engine/model/modelfinalization.js';
import { RGBColor } from '../source/engine/model/color.js';
import { ConvertModelToThreeObject, ModelToThreeConversionParams, ModelToThreeConversionOutput } from '../source/engine/threejs/threeconverter.js';
import { OcctFixtureGenerator, FixtureStats } from './occtfixture.js';
import { BuildReferenceModel, BuildFastModel } from './exportmodels.js';

function mb (bytes)
{
    return (bytes / (1024 * 1024)).toFixed (1);
}

function Finalize (model)
{
    FinalizeModel (model, {
        defaultLineMaterialColor : new RGBColor (100, 100, 100),
        defaultMaterialColor : new RGBColor (200, 200, 200)
    });
}

function ToThree (model)
{
    return new Promise ((resolve) => {
        ConvertModelToThreeObject (model, new ModelToThreeConversionParams (), new ModelToThreeConversionOutput (), {
            onTextureLoaded : () => {},
            onModelLoaded : resolve
        });
    });
}

async function Measure (label, buildModel, fixture)
{
    global.gc ();
    let baselineRss = process.memoryUsage ().rss;
    let baselineHeap = process.memoryUsage ().heapUsed;

    let model = buildModel (fixture);
    global.gc ();
    let afterModelRss = process.memoryUsage ().rss;
    let afterModelHeap = process.memoryUsage ().heapUsed;

    Finalize (model);
    global.gc ();
    let afterFinalizeHeap = process.memoryUsage ().heapUsed;

    let threeObject = await ToThree (model);
    global.gc ();
    let peakRss = process.memoryUsage ().rss;
    let peakHeap = process.memoryUsage ().heapUsed;

    let meshCount = 0;
    threeObject.traverse ((o) => { if (o.isMesh) meshCount += 1; });

    console.log ('[' + label + '] three meshes=' + meshCount);
    console.log ('  RSS  baseline=' + mb (baselineRss) + ' MiB  afterModel=' + mb (afterModelRss) +
        ' MiB  peak(after three)=' + mb (peakRss) + ' MiB');
    console.log ('  Heap baseline=' + mb (baselineHeap) + ' MiB  afterModel=' + mb (afterModelHeap) +
        ' MiB  afterFinalize=' + mb (afterFinalizeHeap) + ' MiB  peak=' + mb (peakHeap) + ' MiB');
    console.log ('  Net RSS over idle baseline: ' + mb (peakRss - baselineRss) + ' MiB');
    return { peakRss, baselineRss };
}

async function main ()
{
    let mode = process.env.MEM_MODE;
    if (mode === 'ref' || mode === 'fast') {
        let fixture = new OcctFixtureGenerator ({
            partCount : 100,
            surfacesPerPart : 35,
            gridSize : 8
        }).Generate ();
        let plainFixture = structuredClone (fixture);
        for (let mesh of plainFixture.meshes) {
            mesh.attributes.position.array = Array.from (mesh.attributes.position.array);
            mesh.attributes.normal.array = Array.from (mesh.attributes.normal.array);
            mesh.index.array = Array.from (mesh.index.array);
        }
        let builder = mode === 'ref' ? BuildReferenceModel : BuildFastModel;
        let source = mode === 'ref' ? plainFixture : fixture;
        await Measure (mode, builder, source);
        return;
    }

    let fixture = new OcctFixtureGenerator ({
        partCount : 100,
        surfacesPerPart : 35,
        gridSize : 8
    }).Generate ();
    console.log ('Fixture: ' + JSON.stringify (FixtureStats (fixture)));

    let plainFixture = structuredClone (fixture);
    for (let mesh of plainFixture.meshes) {
        mesh.attributes.position.array = Array.from (mesh.attributes.position.array);
        mesh.attributes.normal.array = Array.from (mesh.attributes.normal.array);
        mesh.index.array = Array.from (mesh.index.array);
    }

    let ref = await Measure ('REFERENCE (original path)', BuildReferenceModel, plainFixture);
    global.gc ();
    let fast = await Measure ('OPTIMIZED (fast path)', BuildFastModel, fixture);

    console.log ();
    console.log ('Peak RSS reduction: ' + mb (ref.peakRss - fast.peakRss) + ' MiB (' +
        ((1 - fast.peakRss / ref.peakRss) * 100).toFixed (1) + '%)');
    console.log ('\nFor clean per-process RSS peaks, run:');
    console.log ('  MEM_MODE=ref  node --expose-gc perftest/memory.js');
    console.log ('  MEM_MODE=fast node --expose-gc perftest/memory.js');
}

main ();
