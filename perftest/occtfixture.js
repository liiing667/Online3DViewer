/*
 * Generates a synthetic occt-import-js result object that matches the real
 * structure consumed by ImporterOcct.ImportResultJson:
 *
 *   {
 *       success : true,
 *       root : { name, meshes : [meshIndex...], children : [node...] },
 *       meshes : [
 *           {
 *               name, color : [r,g,b] | null,
 *               attributes : { position : { array, itemSize }, normal? , color? },
 *               index : { array },
 *               brep_faces : [{ first, last, color : [r,g,b] | null }...]
 *           }
 *       ]
 *   }
 *
 * Scale knobs reproduce the task fixture: 100 parts, at most 200 surfaces per
 * part, at most 500k triangles and 500k vertices overall, millimeter-like
 * coordinates.
 */

export class OcctFixtureGenerator
{
    constructor (params)
    {
        this.params = {
            partCount : 100,
            surfacesPerPart : 120,
            gridSize : 9
        };
        Object.assign (this.params, params);
    }

    Generate ()
    {
        let meshes = [];
        let rootChildren = [];

        let partsPerRow = 10;
        let spacing = 120.0;

        for (let partIndex = 0; partIndex < this.params.partCount; partIndex++) {
            let meshIndex = meshes.length;
            let mesh = this.GenerateMesh (partIndex);
            meshes.push (mesh);

            let row = Math.floor (partIndex / partsPerRow);
            let col = partIndex % partsPerRow;
            let offsetX = (col - partsPerRow / 2) * spacing;
            let offsetY = (row - partsPerRow / 2) * spacing;

            rootChildren.push ({
                name : 'Part_' + String (partIndex).padStart (3, '0'),
                meshes : [meshIndex],
                children : []
            });
            void offsetX;
            void offsetY;
        }

        return {
            success : true,
            format : 'step',
            root : {
                name : 'AssemblyRoot',
                meshes : [],
                children : rootChildren
            },
            meshes : meshes
        };
    }

    GenerateMesh (partIndex)
    {
        // Each "surface" is a tessellated patch of gridSize x gridSize quads.
        let g = this.params.gridSize;
        let surfaceCount = this.params.surfacesPerPart;

        let positions = [];
        let normals = [];
        let indices = [];
        let brepFaces = [];

        let baseColor = this.PartColor (partIndex);

        for (let surfaceIndex = 0; surfaceIndex < surfaceCount; surfaceIndex++) {
            let firstTriangle = indices.length / 3;
            let firstVertex = positions.length / 3;

            let angle = (surfaceIndex / surfaceCount) * Math.PI * 2.0;
            let cx = Math.cos (angle) * (10.0 + (surfaceIndex % 7));
            let cy = Math.sin (angle) * (10.0 + (surfaceIndex % 5));
            let cz = (surfaceIndex % 11) * 1.5;
            let patchSize = 4.0 + (surfaceIndex % 3);

            for (let iy = 0; iy <= g; iy++) {
                for (let ix = 0; ix <= g; ix++) {
                    let u = ix / g;
                    let v = iy / g;
                    let x = cx + (u - 0.5) * patchSize;
                    let y = cy + (v - 0.5) * patchSize;
                    // Curved patch so normals are non-trivial, like real B-rep faces.
                    let z = cz + Math.sin (u * Math.PI) * Math.cos (v * Math.PI) * 1.2;
                    positions.push (x, y, z);

                    let nx = -Math.cos (u * Math.PI) * Math.PI * Math.cos (v * Math.PI) * 1.2;
                    let ny = Math.sin (u * Math.PI) * Math.sin (v * Math.PI) * Math.PI * 1.2;
                    let nl = Math.sqrt (nx * nx + ny * ny + 1.0);
                    normals.push (nx / nl, ny / nl, 1.0 / nl);
                }
            }

            for (let iy = 0; iy < g; iy++) {
                for (let ix = 0; ix < g; ix++) {
                    let a = firstVertex + iy * (g + 1) + ix;
                    let b = a + 1;
                    let c = a + (g + 1);
                    let d = c + 1;
                    indices.push (a, c, b);
                    indices.push (b, c, d);
                }
            }

            let lastTriangle = indices.length / 3 - 1;

            // Every 8th face carries an explicit color (matches STEP styled items).
            let faceColor = null;
            if (surfaceIndex % 8 === 3) {
                faceColor = [
                    Math.min (1.0, baseColor[0] + 0.25),
                    Math.max (0.0, baseColor[1] - 0.15),
                    Math.min (1.0, baseColor[2] + 0.1)
                ];
            }
            brepFaces.push ({
                first : firstTriangle,
                last : lastTriangle,
                color : faceColor
            });
        }

        let meshColor = (partIndex % 5 === 0) ? null : baseColor;

        return {
            name : 'Mesh_' + String (partIndex).padStart (3, '0'),
            color : meshColor,
            attributes : {
                position : {
                    array : new Float64Array (positions),
                    itemSize : 3
                },
                normal : {
                    array : new Float64Array (normals),
                    itemSize : 3
                }
            },
            index : {
                array : new Uint32Array (indices)
            },
            brep_faces : brepFaces
        };
    }

    PartColor (partIndex)
    {
        let h = (partIndex * 0.61803398875) % 1.0;
        let i = Math.floor (h * 6.0);
        let f = h * 6.0 - i;
        let r = 0.0, g = 0.0, b = 0.0;
        switch (i % 6) {
        case 0: r = 1.0; g = f; b = 0.0; break;
        case 1: r = 1.0 - f; g = 1.0; b = 0.0; break;
        case 2: r = 0.0; g = 1.0; b = f; break;
        case 3: r = 0.0; g = 1.0 - f; b = 1.0; break;
        case 4: r = f; g = 0.0; b = 1.0; break;
        default: r = 1.0; g = 0.0; b = 1.0 - f; break;
        }
        return [r, g, b];
    }
}

export function FixtureStats (fixture)
{
    let triangleCount = 0;
    let vertexCount = 0;
    let surfaceCount = 0;
    for (let mesh of fixture.meshes) {
        triangleCount += mesh.index ? mesh.index.array.length / 3 : mesh.attributes.position.array.length / 9;
        vertexCount += mesh.attributes.position.array.length / 3;
        surfaceCount += mesh.brep_faces.length;
    }
    return {
        parts : fixture.root.children.length,
        meshes : fixture.meshes.length,
        surfaces : surfaceCount,
        triangles : triangleCount,
        vertices : vertexCount
    };
}
