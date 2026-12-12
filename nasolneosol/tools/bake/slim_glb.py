# 블렌더(백그라운드)로 생성 GLB 를 가볍게: 면 수 줄이기 + 텍스처 1024 JPEG
# 사용: blender -b -P slim_glb.py -- 입력.glb 출력.glb 목표삼각형수 [텍스처크기]
import bpy, sys
argv = sys.argv[sys.argv.index('--') + 1:]
src, dst, target = argv[0], argv[1], int(argv[2])
tex = int(argv[3]) if len(argv) > 3 else 1024
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
total = sum(len(o.data.polygons) for o in meshes)
ratio = min(1.0, target / max(1, total))
for o in meshes:
    if ratio < 1:
        mod = o.modifiers.new('dec', 'DECIMATE')
        mod.ratio = ratio
        mod.use_collapse_triangulate = True
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier=mod.name)
for img in bpy.data.images:
    if img.size[0] > tex:
        img.scale(tex, tex)
    img.file_format = 'JPEG'
bpy.context.scene.render.image_settings.quality = 82
bpy.ops.export_scene.gltf(filepath=dst, export_format='GLB', export_image_format='JPEG', export_jpeg_quality=82, export_draco_mesh_compression_enable=False, export_apply=True)
print('SLIM', src, total, '->', sum(len(o.data.polygons) for o in meshes))
