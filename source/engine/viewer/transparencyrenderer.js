import * as THREE from 'three';

export const TransparentLayer = 1;

const MaxPeeledLayerCount = 8;

const PeelFragmentDeclarations =
'uniform sampler2D oitPrevDepth;\n' +
'uniform sampler2D oitOpaqueDepth;\n' +
'uniform vec2 oitResolution;\n' +
'uniform float oitHasPrevDepth;\n';

const PeelFragmentMainStart =
'vec2 oitScreenUv = gl_FragCoord.xy / oitResolution;\n' +
'float oitOpaqueDepthValue = texture2D (oitOpaqueDepth, oitScreenUv).r;\n' +
'if (gl_FragCoord.z > oitOpaqueDepthValue) {\n' +
'    discard;\n' +
'}\n' +
'if (oitHasPrevDepth > 0.5) {\n' +
'    float oitPrevDepthValue = texture2D (oitPrevDepth, oitScreenUv).r;\n' +
'    if (gl_FragCoord.z <= oitPrevDepthValue) {\n' +
'        discard;\n' +
'    }\n' +
'}\n';

const QuadVertexShader =
'varying vec2 vUv;\n' +
'void main ()\n' +
'{\n' +
'    vUv = uv;\n' +
'    gl_Position = vec4 (position.xy, 0.0, 1.0);\n' +
'}\n';

const CompositeFragmentShader =
'uniform sampler2D tPeel;\n' +
'varying vec2 vUv;\n' +
'void main ()\n' +
'{\n' +
'    vec4 peelColor = texture2D (tPeel, vUv);\n' +
'    gl_FragColor = vec4 (peelColor.rgb * peelColor.a, peelColor.a);\n' +
'}\n';

const FinalFragmentShader =
'uniform sampler2D tOpaque;\n' +
'uniform sampler2D tAccum;\n' +
'varying vec2 vUv;\n' +
'void main ()\n' +
'{\n' +
'    vec4 opaqueColor = texture2D (tOpaque, vUv);\n' +
'    vec4 accumColor = texture2D (tAccum, vUv);\n' +
'    gl_FragColor = vec4 (\n' +
'        accumColor.rgb + (1.0 - accumColor.a) * opaqueColor.rgb,\n' +
'        accumColor.a + (1.0 - accumColor.a) * opaqueColor.a\n' +
'    );\n' +
'}\n';

function CreateDepthTexture (width, height)
{
    let depthTexture = new THREE.DepthTexture (width, height);
    depthTexture.type = THREE.FloatType;
    depthTexture.format = THREE.DepthFormat;
    depthTexture.minFilter = THREE.NearestFilter;
    depthTexture.magFilter = THREE.NearestFilter;
    return depthTexture;
}

/**
 * Renders transparent meshes with depth peeling order independent transparency.
 * Transparent surfaces are peeled layer by layer from front to back, and every
 * layer is composited under the already accumulated color, so overlapping and
 * intersecting transparent surfaces are blended in correct depth order
 * independently of the mesh and triangle order.
 */
export class TransparencyRenderer
{
    constructor (renderer)
    {
        this.renderer = renderer;
        this.peeledLayerCount = MaxPeeledLayerCount;

        this.opaqueTarget = null;
        this.accumTarget = null;
        this.peelTargets = [null, null];

        this.uniforms = {
            prevDepth : { value : null },
            opaqueDepth : { value : null },
            resolution : { value : new THREE.Vector2 (1, 1) },
            hasPrevDepth : { value : 0.0 }
        };

        this.quadCamera = new THREE.OrthographicCamera (-1, 1, 1, -1, 0, 1);
        this.quadScene = new THREE.Scene ();

        this.compositeMaterial = new THREE.ShaderMaterial ({
            uniforms : {
                tPeel : { value : null }
            },
            vertexShader : QuadVertexShader,
            fragmentShader : CompositeFragmentShader,
            depthTest : false,
            depthWrite : false,
            transparent : true,
            blending : THREE.CustomBlending,
            blendEquation : THREE.AddEquation,
            blendSrc : THREE.OneMinusDstAlphaFactor,
            blendDst : THREE.OneFactor,
            blendSrcAlpha : THREE.OneMinusDstAlphaFactor,
            blendDstAlpha : THREE.OneFactor
        });

        this.finalMaterial = new THREE.ShaderMaterial ({
            uniforms : {
                tOpaque : { value : null },
                tAccum : { value : null }
            },
            vertexShader : QuadVertexShader,
            fragmentShader : FinalFragmentShader,
            depthTest : false,
            depthWrite : false,
            blending : THREE.NoBlending
        });

        this.quadMesh = new THREE.Mesh (
            new THREE.PlaneGeometry (2, 2),
            this.finalMaterial
        );
        this.quadMesh.frustumCulled = false;
        this.quadScene.add (this.quadMesh);
    }

    PatchMaterial (material)
    {
        if (material.userData.transparencyPatched) {
            return;
        }
        material.userData.transparencyPatched = true;

        material.depthTest = true;
        material.depthWrite = true;
        material.blending = THREE.NoBlending;

        let uniforms = this.uniforms;
        material.onBeforeCompile = (shader) => {
            shader.uniforms.oitPrevDepth = uniforms.prevDepth;
            shader.uniforms.oitOpaqueDepth = uniforms.opaqueDepth;
            shader.uniforms.oitResolution = uniforms.resolution;
            shader.uniforms.oitHasPrevDepth = uniforms.hasPrevDepth;
            shader.fragmentShader = shader.fragmentShader.replace (
                'void main() {',
                PeelFragmentDeclarations + 'void main() {\n' + PeelFragmentMainStart
            );
        };
        material.customProgramCacheKey = () => {
            return 'transparency-peel';
        };
        material.needsUpdate = true;
    }

    Render (scene, camera)
    {
        let renderer = this.renderer;
        this.UpdateTargets ();

        let originalAutoClear = renderer.autoClear;
        let originalCameraLayersMask = camera.layers.mask;
        let originalBackground = scene.background;
        let originalClearColor = renderer.getClearColor (new THREE.Color ());
        let originalClearAlpha = renderer.getClearAlpha ();

        renderer.autoClear = false;

        // Render opaque objects and the background to the opaque target.
        camera.layers.mask = 1 << 0;
        renderer.setRenderTarget (this.opaqueTarget);
        renderer.clear (true, true, false);
        renderer.render (scene, camera);

        // Clear the accumulation target for the transparent layers.
        renderer.setClearColor (0x000000, 0.0);
        renderer.setRenderTarget (this.accumTarget);
        renderer.clear (true, false, false);

        // Peel transparent layers from front to back, and composite every
        // peeled layer under the already accumulated color.
        camera.layers.mask = 1 << TransparentLayer;
        scene.background = null;
        for (let layerIndex = 0; layerIndex < this.peeledLayerCount; layerIndex++) {
            let peelTarget = this.peelTargets[layerIndex % 2];
            let prevPeelTarget = this.peelTargets[(layerIndex + 1) % 2];
            if (layerIndex === 0) {
                this.uniforms.hasPrevDepth.value = 0.0;
                this.uniforms.prevDepth.value = null;
            } else {
                this.uniforms.hasPrevDepth.value = 1.0;
                this.uniforms.prevDepth.value = prevPeelTarget.depthTexture;
            }

            renderer.setRenderTarget (peelTarget);
            renderer.clear (true, true, false);
            renderer.render (scene, camera);

            this.compositeMaterial.uniforms.tPeel.value = peelTarget.texture;
            this.quadMesh.material = this.compositeMaterial;
            renderer.setRenderTarget (this.accumTarget);
            renderer.render (this.quadScene, this.quadCamera);
        }
        scene.background = originalBackground;

        // Composite the accumulated transparent color over the opaque color.
        this.finalMaterial.uniforms.tOpaque.value = this.opaqueTarget.texture;
        this.finalMaterial.uniforms.tAccum.value = this.accumTarget.texture;
        this.quadMesh.material = this.finalMaterial;
        renderer.setRenderTarget (null);
        renderer.render (this.quadScene, this.quadCamera);

        renderer.setClearColor (originalClearColor, originalClearAlpha);
        renderer.autoClear = originalAutoClear;
        camera.layers.mask = originalCameraLayersMask;
    }

    UpdateTargets ()
    {
        let size = new THREE.Vector2 ();
        this.renderer.getDrawingBufferSize (size);
        let width = Math.max (1, Math.floor (size.x));
        let height = Math.max (1, Math.floor (size.y));
        if (this.opaqueTarget !== null && this.opaqueTarget.width === width && this.opaqueTarget.height === height) {
            return;
        }

        this.DisposeTargets ();

        this.opaqueTarget = new THREE.WebGLRenderTarget (width, height, {
            minFilter : THREE.NearestFilter,
            magFilter : THREE.NearestFilter,
            format : THREE.RGBAFormat,
            type : THREE.UnsignedByteType,
            depthBuffer : true,
            stencilBuffer : false,
            depthTexture : CreateDepthTexture (width, height),
            samples : 4
        });
        this.opaqueTarget.resolveDepthBuffer = true;

        let accumType = THREE.UnsignedByteType;
        if (this.renderer.extensions.has ('EXT_color_buffer_float')) {
            accumType = THREE.HalfFloatType;
        }
        this.accumTarget = new THREE.WebGLRenderTarget (width, height, {
            minFilter : THREE.NearestFilter,
            magFilter : THREE.NearestFilter,
            format : THREE.RGBAFormat,
            type : accumType,
            depthBuffer : false,
            stencilBuffer : false
        });

        for (let i = 0; i < 2; i++) {
            this.peelTargets[i] = new THREE.WebGLRenderTarget (width, height, {
                minFilter : THREE.NearestFilter,
                magFilter : THREE.NearestFilter,
                format : THREE.RGBAFormat,
                type : THREE.UnsignedByteType,
                depthBuffer : true,
                stencilBuffer : false,
                depthTexture : CreateDepthTexture (width, height)
            });
        }

        this.uniforms.opaqueDepth.value = this.opaqueTarget.depthTexture;
        this.uniforms.resolution.value.set (width, height);
    }

    DisposeTargets ()
    {
        if (this.opaqueTarget !== null) {
            this.opaqueTarget.dispose ();
            this.opaqueTarget = null;
        }
        if (this.accumTarget !== null) {
            this.accumTarget.dispose ();
            this.accumTarget = null;
        }
        for (let i = 0; i < 2; i++) {
            if (this.peelTargets[i] !== null) {
                this.peelTargets[i].dispose ();
                this.peelTargets[i] = null;
            }
        }
    }

    Dispose ()
    {
        this.DisposeTargets ();
        this.quadMesh.geometry.dispose ();
        this.compositeMaterial.dispose ();
        this.finalMaterial.dispose ();
    }
}
