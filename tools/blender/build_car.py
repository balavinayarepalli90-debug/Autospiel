import bpy, bmesh, math
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

def mat(name, color, metal=0.0, rough=0.5, coat=0.0, alpha=1.0, emit=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    if coat: b.inputs['Coat Weight'].default_value = coat
    if emit:
        b.inputs['Emission Color'].default_value = (*emit, 1)
        b.inputs['Emission Strength'].default_value = 1.0
    return m

M = {
 'Paint': mat('Paint', (0.22, 0.012, 0.016), 0.6, 0.3, 1.0),
 'Glass': mat('Glass', (0.02, 0.025, 0.03), 0.0, 0.05),
 'Rubber': mat('Rubber', (0.018, 0.018, 0.018), 0.0, 0.92),
 'Chrome': mat('Chrome', (0.8, 0.8, 0.82), 1.0, 0.12),
 'Rim': mat('Rim', (0.09, 0.095, 0.1), 1.0, 0.32),
 'Caliper': mat('Caliper', (0.45, 0.03, 0.02), 0.2, 0.4),
 'Trim': mat('Trim', (0.02, 0.02, 0.022), 0.1, 0.6),
 'Disc': mat('Disc', (0.35, 0.35, 0.36), 1.0, 0.45),
 'HeadLight': mat('HeadLight', (0.9, 0.9, 0.88), 0.0, 0.1, emit=(1, 0.95, 0.85)),
 'TailLight': mat('TailLight', (0.35, 0.01, 0.01), 0.0, 0.2, emit=(0.6, 0.02, 0.01)),
}

def lerp_tab(tab, f):
    if f <= tab[0][0]: return tab[0][1:]
    for i in range(len(tab) - 1):
        a, b = tab[i], tab[i + 1]
        if a[0] <= f <= b[0]:
            t = (f - a[0]) / (b[0] - a[0])
            t = t * t * (3 - 2 * t)
            return tuple(a[k] + (b[k] - a[k]) * t for k in range(1, len(a)))
    return tab[-1][1:]

def loft(name, tab, fmin, fmax, stations, ring, n_exp, top_ratio, material, END_REAR=0.25, END_FRONT=0.25):
    # tab rows: (f, halfWidth, bottom, top)
    bm = bmesh.new()
    rings = []
    fs = [fmin + (fmax - fmin) * i / (stations - 1) for i in range(stations)]
    for idx, f in enumerate(fs):
        W, B, T = lerp_tab(tab, f)
        end = 1.0
        if idx == 0: end = END_REAR
        if idx == stations - 1: end = END_FRONT
        mid = (B + T) / 2; hh = (T - B) / 2 * end
        r = []
        for k in range(ring):
            th = 2 * math.pi * k / ring
            c, s = math.cos(th), math.sin(th)
            u = math.copysign(abs(c) ** (2 / n_exp), c)
            v = math.copysign(abs(s) ** (2 / n_exp), s)
            wf = W * (1 + (top_ratio - 1) * (v + 1) / 2) * end
            r.append(bm.verts.new((u * wf, -f, mid + v * hh)))
        rings.append(r)
    for i in range(stations - 1):
        for k in range(ring):
            a, b = rings[i][k], rings[i][(k + 1) % ring]
            c, d = rings[i + 1][(k + 1) % ring], rings[i + 1][k]
            bm.faces.new((a, b, c, d))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    ob.data.materials.append(material)
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = ob; ob.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.normals_make_consistent(inside=False); bpy.ops.object.mode_set(mode='OBJECT')
    return ob

def apply_mod(ob, mod):
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=mod.name)

def smooth(ob, angle=40):
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True)
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle))

FA, RA, HT, R = 1.22, -1.33, 0.79, 0.33

body_tab = [  # -Y = nose (low, pointed), +Y = Kamm tail (tall, flat)
 (-2.20, 0.680, 0.30, 0.50),
 (-2.08, 0.820, 0.22, 0.58),
 (-1.85, 0.900, 0.17, 0.67),
 (-1.30, 0.935, 0.15, 0.77),
 (-0.60, 0.920, 0.15, 0.84),
 ( 0.50, 0.915, 0.15, 0.87),
 ( 1.30, 0.945, 0.16, 0.90),
 ( 1.85, 0.935, 0.18, 0.90),
 ( 2.20, 0.900, 0.24, 0.87),
 ( 2.30, 0.860, 0.30, 0.84),
]
body = loft('BodyShell', body_tab, -2.20, 2.30, 46, 36, 3.8, 0.84, M['Paint'], END_REAR=0.3, END_FRONT=0.8)
sub = body.modifiers.new('sub', 'SUBSURF'); sub.levels = 1; apply_mod(body, sub)
# wheel arches
for (x, f) in [(HT, FA), (-HT, FA), (HT, RA), (-HT, RA)]:
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=R + 0.045, depth=0.7, location=(math.copysign(0.95, x), -f, R), rotation=(0, math.pi / 2, 0))
    cyl = bpy.context.active_object
    bo = body.modifiers.new('arch', 'BOOLEAN'); bo.operation = 'DIFFERENCE'; bo.object = cyl; bo.solver = 'EXACT'
    apply_mod(body, bo)
    bpy.data.objects.remove(cyl, do_unlink=True)
smooth(body, 35)

cabin_tab = [
 (-1.70, 0.66, 0.80, 0.86),
 (-1.25, 0.74, 0.82, 1.04),
 (-0.75, 0.76, 0.82, 1.19),
 (-0.20, 0.76, 0.80, 1.21),
 ( 0.25, 0.76, 0.78, 1.10),
 ( 0.72, 0.74, 0.74, 0.82),
]
cabin = loft('Cabin', cabin_tab, -1.70, 0.72, 24, 32, 2.6, 0.74, M['Glass'])
s2 = cabin.modifiers.new('sub', 'SUBSURF'); s2.levels = 1; apply_mod(cabin, s2); smooth(cabin, 50)

roof_tab = [(-1.05, 0.56, 1.10, 1.205), (-0.6, 0.6, 1.17, 1.245), (0.0, 0.6, 1.19, 1.258), (0.25, 0.56, 1.13, 1.20)]
parts = [body, cabin]
def add(prim, mat_name, **kw):
    getattr(bpy.ops.mesh, prim)(**kw)
    o = bpy.context.active_object
    o.data.materials.append(M[mat_name]); parts.append(o); return o

from mathutils import Vector
bpy.context.view_layer.update()
_dg = bpy.context.evaluated_depsgraph_get()
def nose_y(x, z):
    """Front surface Y of the body shell at (x, z), via a ray cast from ahead of the car."""
    ok, loc, nrm, idx, obj, mx = bpy.context.scene.ray_cast(_dg, Vector((x, -4.0, z)), Vector((0, 1, 0)))
    assert ok and obj.name.startswith('BodyShell'), (x, z, ok, obj.name if obj else None)
    return loc.y
for sx in (1, -1):
    h = add('primitive_uv_sphere_add', 'HeadLight', segments=24, ring_count=12, radius=1, location=(sx * 0.58, nose_y(sx * 0.58, 0.55) + 0.06, 0.55))
    h.scale = (0.24, 0.2, 0.07); h.rotation_euler = (math.radians(-20), 0, math.radians(-sx * 10))
    t = add('primitive_cube_add', 'TailLight', size=1, location=(sx * 0.5, 2.13, 0.74))
    t.scale = (0.46, 0.08, 0.06)
    bv = t.modifiers.new('bv', 'BEVEL'); bv.width = 0.02; bv.segments = 3
    m = add('primitive_uv_sphere_add', 'Paint', segments=16, ring_count=8, radius=1, location=(sx * 0.95, -0.6, 0.9))
    m.scale = (0.11, 0.06, 0.06)
    arm = add('primitive_cube_add', 'Trim', size=1, location=(sx * 0.86, -0.6, 0.87)); arm.scale = (0.12, 0.03, 0.025)
    e = add('primitive_cylinder_add', 'Chrome', vertices=20, radius=0.045, depth=0.14, location=(sx * 0.42, 2.16, 0.27), rotation=(math.pi / 2, 0, 0))
g = add('primitive_cube_add', 'Trim', size=1, location=(0, -2.17, 0.34)); g.scale = (0.9, 0.1, 0.13)
gb = g.modifiers.new('bv', 'BEVEL'); gb.width = 0.03; gb.segments = 2
sp = add('primitive_cube_add', 'Trim', size=1, location=(0, -2.08, 0.17)); sp.scale = (1.45, 0.22, 0.025)
df = add('primitive_cube_add', 'Trim', size=1, location=(0, 2.05, 0.24)); df.scale = (1.2, 0.22, 0.1)
for sx in (1, -1):
    sk = add('primitive_cube_add', 'Trim', size=1, location=(sx * 0.8, -0.05, 0.2)); sk.scale = (0.08, 1.5, 0.05)

for o in parts:
    for md in list(o.modifiers): apply_mod(o, md)
    if o not in (body, cabin): smooth(o, 45)

body_root = bpy.data.objects.new('Body', None); scene.collection.objects.link(body_root)
for o in parts:
    o.parent = body_root

def wheel(name, x, f):
    root = bpy.data.objects.new('Wheel_' + name, None); scene.collection.objects.link(root)
    root.location = (x, -f, R)
    outer = 1 if x > 0 else -1
    bpy.ops.mesh.primitive_cylinder_add(vertices=40, radius=R, depth=0.245, location=(0, 0, 0), rotation=(0, math.pi / 2, 0))
    tyre = bpy.context.active_object; tyre.data.materials.append(M['Rubber'])
    bv = tyre.modifiers.new('bv', 'BEVEL'); bv.width = 0.045; bv.segments = 4; apply_mod(tyre, bv)
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.235, depth=0.25, end_fill_type='NOTHING', location=(0, 0, 0), rotation=(0, math.pi / 2, 0))
    rim = bpy.context.active_object; rim.data.materials.append(M['Rim'])
    sol = rim.modifiers.new('sol', 'SOLIDIFY'); sol.thickness = 0.02; apply_mod(rim, sol)
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.19, depth=0.03, location=(-outer * 0.02, 0, 0), rotation=(0, math.pi / 2, 0))
    disc = bpy.context.active_object; disc.data.materials.append(M['Disc'])
    pieces = [tyre, rim, disc]
    for k in range(5):
        a = 2 * math.pi * k / 5
        bpy.ops.mesh.primitive_cube_add(size=1, location=(outer * 0.128, math.cos(a) * 0.12, math.sin(a) * 0.12), rotation=(a + math.pi / 2, 0, 0))
        s = bpy.context.active_object; s.scale = (0.03, 0.045, 0.23); s.data.materials.append(M['Rim']); pieces.append(s)
    bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.05, depth=0.03, location=(outer * 0.135, 0, 0), rotation=(0, math.pi / 2, 0))
    hub = bpy.context.active_object; hub.data.materials.append(M['Chrome']); pieces.append(hub)
    for p in pieces:
        smooth(p, 30); p.parent = root
    # caliper: separate node, origin at wheel centre, does not spin
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0))
    cal = bpy.context.active_object; cal.name = 'Caliper_' + name; cal.data.materials.append(M['Caliper'])
    cal.scale = (0.07, 0.15, 0.09)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for v in cal.data.vertices:
        v.co = Vector((v.co.x + outer * 0.005, v.co.y - 0.11, v.co.z + 0.11))
    bvc = cal.modifiers.new('bv', 'BEVEL'); bvc.width = 0.015; bvc.segments = 2; apply_mod(cal, bvc)
    smooth(cal, 30)
    cal.location = (x, -f, R)

for name, x, f in [('FL', HT, FA), ('FR', -HT, FA), ('RL', HT, RA), ('RR', -HT, RA)]:
    wheel(name, x, f)

bpy.ops.object.select_all(action='SELECT')
tris = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == 'MESH')
print('POLYS', tris)
bpy.ops.export_scene.gltf(filepath='/workspace/autospiel/public/models/coupe.glb', export_format='GLB', export_yup=True, export_apply=True)
# preview render
bpy.ops.object.camera_add(location=(5.2, 3.2, 1.6)); cam = bpy.context.active_object
cam.rotation_euler = (math.radians(78), 0, math.radians(122)); scene.camera = cam
bpy.ops.object.light_add(type='SUN', location=(0, 0, 10)); sun = bpy.context.active_object; sun.rotation_euler = (math.radians(40), math.radians(10), math.radians(30)); sun.data.energy = 4
world = bpy.data.worlds.new('w'); scene.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.6, 0.65, 0.7, 1)
bpy.ops.mesh.primitive_plane_add(size=30); pl = bpy.context.active_object; pl.data.materials.append(mat('Ground', (0.3, 0.3, 0.3), 0, 0.8))
scene.render.engine = 'BLENDER_EEVEE_NEXT'
scene.render.resolution_x = 960; scene.render.resolution_y = 540
scene.render.filepath = '/workspace/autospiel-tex/car_preview.png'
bpy.ops.render.render(write_still=True)
