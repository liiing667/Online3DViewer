# STEP assembly load performance work

This folder contains the benchmark, correctness and memory harnesses used to
speed up the first load of STEP/IGES/BREP assemblies imported through
`occt-import-js`, without dropping any part, hierarchy level, name, color,
triangle, vertex or edge, and without lowering tessellation precision.

## Why the original pipeline was slow

The original load path built the same geometry three times with millions of
small heap objects:

1. `ConvertThreeGeometryToMesh` copied every occt vertex/normal into
   `Coord3D` instances and every triangle into a `Triangle` instance.
2. `FinalizeModel` iterated those objects again to assign normals and
   materials.
3. `ConvertModelToThreeObject` sorted every triangle with a comparator and
   pushed every component into plain JS arrays that `Float32BufferAttribute`
   then copied once more.

A V8 profile of the 100-part / ~450k-triangle fixture showed ~38% of samples
in garbage collection, with the two conversion functions as the top JS hot
spots.

## What changed

* `Mesh` gained an optional flat typed-array representation
  (`SetFastBuffers` / `HasFastBuffers`). All existing accessors
  (`GetVertex`, `GetTriangle`, `EnumerateVertices`, ...) read from those
  buffers, so the rest of the engine is unchanged.
* `ImporterOcct` now feeds the occt typed arrays directly into the model,
  preserving the source element precision (a `Float64Array` stays `Float64`,
  it is never downcast to `Float32`), keeps the index buffer, and stores
  mesh-level and B-rep face colors in a per-triangle material buffer.
* `FinalizeModel` has a fast branch that only fills missing material slots and
  generates flat normals when the importer supplied none. The expensive
  curve-normal path is skipped because occt already provides normals.
* The three.js converter builds render-ready `BufferGeometry` directly from
  the typed arrays and reproduces the original material grouping with a linear
  counting sort instead of a comparator sort.
* `TransformMesh` supports the flat buffers so export and world transforms
  keep working.

Every part, node, name, color, triangle, vertex, normal and B-rep face is
retained. Edge display is untouched: it is generated from the resulting three
geometry with `THREE.EdgesGeometry`, which still receives all triangles.

## Harnesses

Run from the repository root:

```
node --expose-gc perftest/benchmark.js     # stage timings
node perftest/correctness.js               # reference vs optimized equality
node perftest/exportcheck.js               # OBJ/STL/glTF/PLY byte equality
node --expose-gc perftest/memory.js        # heap/RSS comparison
MEM_MODE=ref  node --expose-gc perftest/memory.js
MEM_MODE=fast node --expose-gc perftest/memory.js
```

`occtfixture.js` generates a synthetic occt-import-js result with the same
shape as the real worker output (root node, part nodes, meshes with
`attributes`/`index`/`brep_faces`). The default fixture matches the task
bounds: 100 parts, at most 200 surfaces per part, under 500k triangles and
vertices, millimeter-scale coordinates.

`correctness.js` imports the same fixture with the original object-style
logic (replicated verbatim) and with the optimized path, then asserts equality
of the node tree, mesh names, every vertex, triangle, normal, material
assignment, transform result, bounding box, volume, surface area, and the
final three.js geometry buffers and material groups. Scenarios cover vertex
colors, UVs, `Uint16` indices, missing index buffers, missing normals,
missing colors and nested hierarchies.

## Measured results (Node, 100 parts / 448k triangles / 283k vertices)

| Stage                | Original | Optimized |
|----------------------|----------|-----------|
| occt JSON -> OV model | ~119 ms  | ~5 ms     |
| FinalizeModel         | ~10 ms   | ~3 ms     |
| OV model -> three.js  | ~187 ms  | ~26 ms    |
| **Total**             | ~316 ms  | ~33 ms    |

That is roughly a 9.5x speed-up on the post-worker pipeline (the requirement
is 1.5x). Model-stage retained heap drops from ~120 MiB to ~1 MiB and the net
RSS added over an idle process drops from ~135 MiB to ~37 MiB, well inside the
512 MiB process budget. The absolute numbers vary with the machine; the
harness prints the current values on every run.

The occt WASM tessellation itself is unchanged and runs in the existing web
worker, so tessellation precision (`linearDeflection` / `angularDeflection`)
is identical to the original.
