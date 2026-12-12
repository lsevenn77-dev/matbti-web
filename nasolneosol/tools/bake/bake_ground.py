# 블렌더(백그라운드)에서 마을 땅에 AO(주변 가림 그림자)를 굽는다.
# 사용: blender -b -P bake_ground.py -- village.f32 out.png 2048 samples
import bpy, sys, struct, array
argv = sys.argv[sys.argv.index('--') + 1:]
src, out, res, samples = argv[0], argv[1], int(argv[2]), int(argv[3])
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.samples = samples
sc.cycles.use_denoising = False
# 마을 물체 (three.js 좌표: y 위 → 블렌더: z 위, three z → 블렌더 -y)
f = array.array('f'); f.frombytes(open(src, 'rb').read())
n = len(f) // 3
verts = [(f[i*3], -f[i*3+2], f[i*3+1]) for i in range(n)]
faces = [(i, i+1, i+2) for i in range(0, n, 3)]
me = bpy.data.meshes.new('village'); me.from_pydata(verts, [], faces); me.update()
vo = bpy.data.objects.new('village', me); sc.collection.objects.link(vo)
mat = bpy.data.materials.new('occ'); mat.use_nodes = True; me.materials.append(mat)
# 땅: 220 x 200, three 의 PlaneGeometry UV 와 같게 (u: x -110→110, v: three z +100→-100)
gm = bpy.data.meshes.new('ground')
gv = [(-110, -100, 0), (110, -100, 0), (110, 100, 0), (-110, 100, 0)]
gm.from_pydata(gv, [], [(0, 1, 2, 3)]); gm.update()
uv = gm.uv_layers.new(name='UVMap')
for loop in gm.loops:
    x, y, _ = gv[loop.vertex_index]
    uv.data[loop.index].uv = ((x + 110) / 220, (y + 100) / 200)
go = bpy.data.objects.new('ground', gm); sc.collection.objects.link(go)
img = bpy.data.images.new('ao', res, int(res * 200 / 220), alpha=False, float_buffer=False)
gmat = bpy.data.materials.new('g'); gmat.use_nodes = True; gm.materials.append(gmat)
node = gmat.node_tree.nodes.new('ShaderNodeTexImage'); node.image = img
gmat.node_tree.nodes.active = node
for o in sc.objects: o.select_set(False)
go.select_set(True); bpy.context.view_layer.objects.active = go
sc.world = bpy.data.worlds.new('w')
sc.cycles.bake_type = 'AO'
sc.world.light_settings.distance = 6.0  # 이보다 먼 것은 가리지 않음 (넓고 부드러운 그림자)
bpy.ops.object.bake(type='AO', margin=2)
img.filepath_raw = out; img.file_format = 'PNG'; img.save()
print('BAKED', out, n // 3, 'tris')
