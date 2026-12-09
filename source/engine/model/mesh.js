import { Coord2D } from '../geometry/coord2d.js';
import { Coord3D } from '../geometry/coord3d.js';
import { RGBColor } from './color.js';
import { ModelObject3D } from './object.js';
import { Triangle } from './triangle.js';

export class Mesh extends ModelObject3D
{
    constructor ()
    {
        super ();
        this.vertices = [];
        this.vertexColors = [];
        this.normals = [];
        this.uvs = [];
        this.lines = [];
        this.triangles = [];

        // Fast path for importers that already own flat typed arrays (e.g.
        // occt-import-js). When these buffers are present the object-style
        // arrays above stay empty and every accessor reads from the buffers,
        // so the rest of the engine (finalization, export, three.js
        // conversion) keeps working without creating millions of small
        // Coord3D/Triangle objects.
        this.vertexBuffer = null;
        this.vertexColorBuffer = null;
        this.normalBuffer = null;
        this.textureUVBuffer = null;
        this.indexBuffer = null;
        this.triangleMaterialBuffer = null;
    }

    HasFastBuffers ()
    {
        return this.vertexBuffer !== null;
    }

    /*
     * Replaces the whole content with flat typed arrays.
     *   vertexBuffer        Float32Array/Float64Array, 3 components per vertex
     *   indexBuffer         Uint32Array/Uint16Array, 3 indices per triangle
     *   normalBuffer        optional, same layout as vertexBuffer
     *   vertexColorBuffer   optional, 3 components per vertex
     *   textureUVBuffer     optional, 2 components per uv
     *   triangleMaterialBuffer optional, one material index per triangle
     */
    SetFastBuffers (buffers)
    {
        this.vertexBuffer = buffers.vertexBuffer;
        this.indexBuffer = buffers.indexBuffer;
        this.normalBuffer = buffers.normalBuffer !== undefined ? buffers.normalBuffer : null;
        this.vertexColorBuffer = buffers.vertexColorBuffer !== undefined ? buffers.vertexColorBuffer : null;
        this.textureUVBuffer = buffers.textureUVBuffer !== undefined ? buffers.textureUVBuffer : null;
        this.triangleMaterialBuffer = buffers.triangleMaterialBuffer !== undefined ? buffers.triangleMaterialBuffer : null;
    }

    VertexCount ()
    {
        if (this.vertexBuffer !== null) {
            return this.vertexBuffer.length / 3;
        }
        return this.vertices.length;
    }

    VertexColorCount ()
    {
        if (this.vertexColorBuffer !== null) {
            return this.vertexColorBuffer.length / 3;
        }
        return this.vertexColors.length;
    }

    NormalCount ()
    {
        if (this.normalBuffer !== null) {
            return this.normalBuffer.length / 3;
        }
        return this.normals.length;
    }

    TextureUVCount ()
    {
        if (this.textureUVBuffer !== null) {
            return this.textureUVBuffer.length / 2;
        }
        return this.uvs.length;
    }

    LineCount ()
    {
        return this.lines.length;
    }

    LineSegmentCount ()
    {
        let lineSegmentCount = 0;
        for (let line of this.lines) {
            lineSegmentCount += line.SegmentCount ();
        }
        return lineSegmentCount;
    }

    TriangleCount ()
    {
        if (this.indexBuffer !== null) {
            return this.indexBuffer.length / 3;
        }
        return this.triangles.length;
    }

    AddVertex (vertex)
    {
        this.vertices.push (vertex);
        return this.vertices.length - 1;
    }

    SetVertex (index, vertex)
    {
        this.vertices[index] = vertex;
    }

    GetVertex (index)
    {
        if (this.vertexBuffer !== null) {
            let offset = index * 3;
            return new Coord3D (
                this.vertexBuffer[offset],
                this.vertexBuffer[offset + 1],
                this.vertexBuffer[offset + 2]
            );
        }
        return this.vertices[index];
    }

    AddVertexColor (color)
    {
        this.vertexColors.push (color);
        return this.vertexColors.length - 1;
    }

    SetVertexColor (index, color)
    {
        this.vertexColors[index] = color;
    }

    GetVertexColor (index)
    {
        if (this.vertexColorBuffer !== null) {
            let offset = index * 3;
            return new RGBColor (
                Math.round (this.vertexColorBuffer[offset] * 255.0),
                Math.round (this.vertexColorBuffer[offset + 1] * 255.0),
                Math.round (this.vertexColorBuffer[offset + 2] * 255.0)
            );
        }
        return this.vertexColors[index];
    }

    AddNormal (normal)
    {
        this.normals.push (normal);
        return this.normals.length - 1;
    }

SetNormal (index, normal)
    {
        this.normals[index] = normal;
    }

    GetNormal (index)
    {
        if (this.normalBuffer !== null) {
            let offset = index * 3;
            return new Coord3D (
                this.normalBuffer[offset],
                this.normalBuffer[offset + 1],
                this.normalBuffer[offset + 2]
            );
        }
        return this.normals[index];
    }

    AddTextureUV (uv)
    {
        this.uvs.push (uv);
        return this.uvs.length - 1;
    }

    SetTextureUV (index, uv)
    {
        this.uvs[index] = uv;
    }

    GetTextureUV (index)
    {
        if (this.textureUVBuffer !== null) {
            let offset = index * 2;
            return new Coord2D (
                this.textureUVBuffer[offset],
                this.textureUVBuffer[offset + 1]
            );
        }
        return this.uvs[index];
    }

    AddLine (line)
    {
        this.lines.push (line);
        return this.lines.length - 1;
    }

    GetLine (index)
    {
        return this.lines[index];
    }

    AddTriangle (triangle)
    {
        this.triangles.push (triangle);
        return this.triangles.length - 1;
    }

    GetTriangle (index)
    {
        if (this.indexBuffer !== null) {
            let offset = index * 3;
            let triangle = new Triangle (
                this.indexBuffer[offset],
                this.indexBuffer[offset + 1],
                this.indexBuffer[offset + 2]
            );
            if (this.normalBuffer !== null) {
                triangle.SetNormals (triangle.v0, triangle.v1, triangle.v2);
            }
            if (this.vertexColorBuffer !== null) {
                triangle.SetVertexColors (triangle.v0, triangle.v1, triangle.v2);
            }
            if (this.textureUVBuffer !== null) {
                triangle.SetTextureUVs (triangle.v0, triangle.v1, triangle.v2);
            }
            if (this.triangleMaterialBuffer !== null) {
                triangle.SetMaterial (this.triangleMaterialBuffer[index]);
            }
            triangle.SetCurve (0);
            return triangle;
        }
        return this.triangles[index];
    }

    GetTriangleMaterial (index)
    {
        if (this.triangleMaterialBuffer !== null) {
            return this.triangleMaterialBuffer[index];
        }
        return this.triangles[index].mat;
    }

    SetTriangleMaterial (index, materialIndex)
    {
        if (this.triangleMaterialBuffer !== null) {
            this.triangleMaterialBuffer[index] = materialIndex;
            return;
        }
        this.triangles[index].SetMaterial (materialIndex);
    }

    EnumerateVertices (onVertex)
    {
        if (this.vertexBuffer !== null) {
            for (let i = 0; i < this.vertexBuffer.length; i += 3) {
                onVertex (new Coord3D (
                    this.vertexBuffer[i],
                    this.vertexBuffer[i + 1],
                    this.vertexBuffer[i + 2]
                ));
            }
            return;
        }
        for (const vertex of this.vertices) {
            onVertex (vertex);
        }
    }

    EnumerateTriangleVertexIndices (onTriangleVertexIndices)
    {
        if (this.indexBuffer !== null) {
            for (let i = 0; i < this.indexBuffer.length; i += 3) {
                onTriangleVertexIndices (
                    this.indexBuffer[i],
                    this.indexBuffer[i + 1],
                    this.indexBuffer[i + 2]
                );
            }
            return;
        }
        for (const triangle of this.triangles) {
            onTriangleVertexIndices (triangle.v0, triangle.v1, triangle.v2);
        }
    }

    EnumerateTriangleVertices (onTriangleVertices)
    {
        if (this.vertexBuffer !== null && this.indexBuffer !== null) {
            for (let i = 0; i < this.indexBuffer.length; i += 3) {
                let i0 = this.indexBuffer[i] * 3;
                let i1 = this.indexBuffer[i + 1] * 3;
                let i2 = this.indexBuffer[i + 2] * 3;
                onTriangleVertices (
                    new Coord3D (this.vertexBuffer[i0], this.vertexBuffer[i0 + 1], this.vertexBuffer[i0 + 2]),
                    new Coord3D (this.vertexBuffer[i1], this.vertexBuffer[i1 + 1], this.vertexBuffer[i1 + 2]),
                    new Coord3D (this.vertexBuffer[i2], this.vertexBuffer[i2 + 1], this.vertexBuffer[i2 + 2])
                );
            }
            return;
        }
        for (const triangle of this.triangles) {
            let v0 = this.vertices[triangle.v0];
            let v1 = this.vertices[triangle.v1];
            let v2 = this.vertices[triangle.v2];
            onTriangleVertices (v0, v1, v2);
        }
    }

    Clone ()
    {
        let cloned = new Mesh ();

        cloned.SetName (this.GetName ());
        this.CloneProperties (cloned);

        if (this.HasFastBuffers ()) {
            cloned.SetFastBuffers ({
                vertexBuffer : this.vertexBuffer.slice (),
                indexBuffer : this.indexBuffer.slice (),
                normalBuffer : this.normalBuffer !== null ? this.normalBuffer.slice () : null,
                vertexColorBuffer : this.vertexColorBuffer !== null ? this.vertexColorBuffer.slice () : null,
                textureUVBuffer : this.textureUVBuffer !== null ? this.textureUVBuffer.slice () : null,
                triangleMaterialBuffer : this.triangleMaterialBuffer !== null ? this.triangleMaterialBuffer.slice () : null
            });
            return cloned;
        }

        for (let i = 0; i < this.VertexCount (); i++) {
            let vertex = this.GetVertex (i);
            cloned.AddVertex (vertex.Clone ());
        }

        for (let i = 0; i < this.VertexColorCount (); i++) {
            let color = this.GetVertexColor (i);
            cloned.AddVertexColor (color.Clone ());
        }

        for (let i = 0; i < this.NormalCount (); i++) {
            let normal = this.GetNormal (i);
            cloned.AddNormal (normal.Clone ());
        }

        for (let i = 0; i < this.TextureUVCount (); i++) {
            let uv = this.GetTextureUV (i);
            cloned.AddTextureUV (uv.Clone ());
        }

        for (let i = 0; i < this.LineCount (); i++) {
            let line = this.GetLine (i);
            cloned.AddLine (line.Clone ());
        }

        for (let i = 0; i < this.TriangleCount (); i++) {
            let triangle = this.GetTriangle (i);
            cloned.AddTriangle (triangle.Clone ());
        }

        return cloned;
    }
}
