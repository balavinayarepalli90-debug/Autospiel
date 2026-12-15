# Autospiel hero coupe — fully scripted in Blender 4.2 (bpy). Run: blender -b --python build_car.py
# Contract (glTF, Y-up, +Z forward): origin on ground at CG, front axle z=+1.22, rear axle z=-1.33,
# half-track 0.79, wheel radius 0.33. Nodes: Body (BodyMesh), Wheel_FL/FR/RL/RR (spin about local X),
# Caliper_FL/FR/RL/RR (do not spin). Blender: -Y = forward, +Z = up.
import bpy, bmesh, math
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
OUT_GLB = '/workspace/autospiel/public/models/coupe.glb'
OUT_PREVIEW = '/workspace/autospiel-tex/car_preview'

def mat(name, color, metal=0.0, rough=0.5, coat=0.0, alpha=1.0, emit=None, double=False):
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
    if alpha < 1.0:
        b.inputs['Alpha'].default_value = alpha
        m.blend_method = 'BLEND'
        if hasattr(m, 'surface_render_method'): m.surface_render_method = 'BLENDED'
    m.use_backface_culling = not double
    return m

M = {
 'Paint': mat('Paint', (0.22, 0.012, 0.016), 0.6, 0.3, 1.0),
 'Glass': mat('Glass', (0.02, 0.025, 0.03), 0.0, 0.05),
 'Rubber': mat('Rubber', (0.018, 0.018, 0.018), 0.0, 0.92),
 'Chrome': mat('Chrome', (0.8, 0.8, 0.82), 1.0, 0.12),
 'Rim': mat('Rim', (0.09, 0.095, 0.1), 1.0, 0.32, double=True),
 'Caliper': mat('Caliper', (0.45, 0.03, 0.02), 0.2, 0.4),
 'Trim': mat('Trim', (0.02, 0.02, 0.022), 0.1, 0.6, double=True),
 'Disc': mat('Disc', (0.35, 0.35, 0.36), 1.0, 0.45),
 'HeadLight': mat('HeadLight', (0.9, 0.9, 0.88), 0.0, 0.1, emit=(1, 0.95, 0.85)),
 'TailLight': mat('TailLight', (0.35, 0.01, 0.01), 0.0, 0.2, emit=(0.6, 0.02, 0.01)),
 # GLB-native (kept as authored by CarView): lamp housings, clear lenses, intake mesh, panel gaps
 'Housing': mat('Housing', (0.035, 0.037, 0.04), 0.85, 0.32),
 'Lens': mat('Lens', (0.9, 0.92, 0.95), 0.0, 0.03, alpha=0.16),
 'Grille': mat('Grille', (0.012, 0.012, 0.013), 0.2, 0.75, double=True),
 'Seam': mat('Seam', (0.006, 0.005, 0.005), 0.0, 0.9),
}

def clamp01(t): return max(0.0, min(1.0, t))
def sstep(e0, e1, x):
    t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t)

def activate(ob):
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = ob; ob.select_set(True)
def apply_mod(ob, mod):
    activate(ob); bpy.ops.object.modifier_apply(modifier=mod.name)
def smooth(ob, angle=35):
    activate(ob); bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle))
def new_obj(name, bm, mats):
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob)
    for m in mats: ob.data.materials.append(M[m])
    return ob
def make_outside(ob):
    activate(ob); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.normals_make_consistent(inside=False); bpy.ops.object.mode_set(mode='OBJECT')

def lerp_tab(tab, f):
    if f <= tab[0][0]: return tab[0][1:]
    for i in range(len(tab) - 1):
        a, b = tab[i], tab[i + 1]
        if a[0] <= f <= b[0]:
            t = (f - a[0]) / (b[0] - a[0]); t = t * t * (3 - 2 * t)
            return tuple(a[k] + (b[k] - a[k]) * t for k in range(1, len(a)))
    return tab[-1][1:]

def loft(name, tab, stations, ring, n_exp, top_ratio, mats, end=(0.5, 0.5)):
    """Superellipse loft along Blender Y. tab rows: (y, halfWidth, bottomZ, topZ)."""
    bm = bmesh.new(); rings = []
    y0, y1 = tab[0][0], tab[-1][0]
    for idx in range(stations):
        y = y0 + (y1 - y0) * idx / (stations - 1)
        W, B, T = lerp_tab(tab, y)
        e = end[0] if idx == 0 else end[1] if idx == stations - 1 else 1.0
        mid = (B + T) / 2; hh = (T - B) / 2 * e
        r = []
        for k in range(ring):
            th = 2 * math.pi * k / ring
            c, s = math.cos(th), math.sin(th)
            u = math.copysign(abs(c) ** (2 / n_exp), c)
            v = math.copysign(abs(s) ** (2 / n_exp), s)
            wf = W * (1 + (top_ratio - 1) * (v + 1) / 2) * e
            r.append(bm.verts.new((u * wf, y, mid + v * hh)))
        rings.append(r)
    for i in range(stations - 1):
        for k in range(ring):
            bm.faces.new((rings[i][k], rings[i][(k + 1) % ring], rings[i + 1][(k + 1) % ring], rings[i + 1][k]))
    bm.faces.new(list(reversed(rings[0]))); bm.faces.new(rings[-1])
    ob = new_obj(name, bm, mats); make_outside(ob); return ob

FA, RA, HT, R = -1.22, 1.33, 0.79, 0.33   # Blender Y of axles (front is -Y)

# ---------------- body shell: low nose, fender peaks over axles, rear haunches, Kamm tail ----------------
BODY = [
 (-2.24, 0.70, 0.30, 0.50),
 (-2.15, 0.84, 0.22, 0.58),
 (-1.95, 0.91, 0.18, 0.665),
 (-1.55, 0.94, 0.16, 0.73),
 (-1.22, 0.95, 0.16, 0.765),
 (-0.85, 0.925, 0.15, 0.79),
 (-0.30, 0.905, 0.15, 0.815),
 ( 0.40, 0.915, 0.15, 0.845),
 ( 1.00, 0.955, 0.16, 0.875),
 ( 1.33, 0.97, 0.16, 0.89),
 ( 1.80, 0.95, 0.18, 0.905),
 ( 2.15, 0.90, 0.24, 0.905),
 ( 2.30, 0.84, 0.30, 0.875),
]
body = loft('BodyShell', BODY, 56, 48, 4.6, 0.86, ['Paint'], end=(0.55, 0.78))
sub = body.modifiers.new('sub', 'SUBSURF'); sub.levels = 1; apply_mod(body, sub)
body.data.update()
# hood: twin power creases + soft centre bulge (top surface only)
for v in body.data.vertices:
    x, y, z = v.co
    if y < -0.85 and v.normal.z > 0.55:
        w = sstep(-2.18, -1.9, y) * (1 - sstep(-1.05, -0.85, y)) * sstep(0.55, 0.85, v.normal.z)
        ridge = 0.011 * math.exp(-((abs(x) - 0.42) / 0.045) ** 2) + 0.012 * math.exp(-(x / 0.2) ** 2)
        v.co.z += ridge * w
body.data.update()
# wheel arches
for (sx, y) in [(1, FA), (-1, FA), (1, RA), (-1, RA)]:
    bpy.ops.mesh.primitive_cylinder_add(vertices=56, radius=R + 0.05, depth=0.7, location=(sx * 0.98, y, R), rotation=(0, math.pi / 2, 0))
    cyl = bpy.context.active_object
    bo = body.modifiers.new('arch', 'BOOLEAN'); bo.operation = 'DIFFERENCE'; bo.object = cyl; bo.solver = 'EXACT'
    apply_mod(body, bo); bpy.data.objects.remove(cyl, do_unlink=True)
smooth(body, 40)
body.data.update()

def cast(origin, d):
    ok, loc, nrm, idx = body.ray_cast(Vector(origin), Vector(d).normalized())
    if not ok: raise RuntimeError('body ray miss from %s dir %s' % (tuple(origin), tuple(d)))
    return loc.copy(), nrm.copy()

def orient(bm, vnorm):
    for f in bm.faces:
        f.normal_update()
        ref = Vector((0, 0, 0))
        for v in f.verts: ref += vnorm[v]
        if f.normal.dot(ref) < 0: f.normal_flip()

parts = [body]
def ribbon(name, matname, samples, width, off=0.0015):
    hits = [cast(o, d) for o, d in samples]
    bm = bmesh.new(); L, Rr, vn = [], [], {}
    n = len(hits)
    for i, (p, nr) in enumerate(hits):
        t = (hits[min(i + 1, n - 1)][0] - hits[max(i - 1, 0)][0]).normalized()
        s = t.cross(nr).normalized() * (width / 2)
        base = p + nr * off
        a = bm.verts.new(base + s); b = bm.verts.new(base - s); vn[a] = nr; vn[b] = nr
        L.append(a); Rr.append(b)
    for i in range(n - 1): bm.faces.new((L[i], Rr[i], Rr[i + 1], L[i + 1]))
    orient(bm, vn); ob = new_obj(name, bm, [matname]); smooth(ob, 60); parts.append(ob); return ob

def patch(name, matname, u0, u1, lo, hi, nu, nv, origin_fn, d, off_fn):
    bm = bmesh.new(); grid = []; vn = {}
    for i in range(nu + 1):
        u = u0 + (u1 - u0) * i / nu; a, b = lo(u), hi(u); row = []
        for j in range(nv + 1):
            w = a + (b - a) * j / nv
            p, nr = cast(origin_fn(u, w), d)
            v = bm.verts.new(p + nr * off_fn(i / nu, j / nv)); vn[v] = nr; row.append(v)
        grid.append(row)
    for i in range(nu):
        for j in range(nv): bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
    orient(bm, vn); ob = new_obj(name, bm, [matname]); smooth(ob, 50); parts.append(ob); return ob

def lin(a, b, n): return [a + (b - a) * i / (n - 1) for i in range(n)]
FRONT, REAR = (0, 1, 0), (0, -1, 0)
def front_o(x, z): return (x, -4.0, z)
def rear_o(x, z): return (x, 4.0, z)
def top_o(x, y): return (x, y, 4.0)
def side_o(sx): return lambda y, z: (sx * 4.0, y, z)
def side_d(sx): return (-sx, 0, 0)
const = lambda c: (lambda s, t: c)
def dome(base, rise):
    return lambda s, t: base + rise * sstep(0.0, 0.3, min(s, 1 - s, t, 1 - t))

# ---------------- greenhouse: painted roof/pillars, glass DLOs, black frames ----------------
CABIN = [
 (-0.88, 0.70, 0.77, 0.81),
 (-0.55, 0.735, 0.78, 1.02),
 (-0.20, 0.745, 0.79, 1.17),
 ( 0.25, 0.745, 0.79, 1.205),
 ( 0.70, 0.74, 0.79, 1.15),
 ( 1.10, 0.72, 0.79, 1.02),
 ( 1.45, 0.68, 0.79, 0.88),
]
cabin = loft('Cabin', CABIN, 40, 48, 3.2, 0.74, ['Paint', 'Glass', 'Trim'], end=(0.4, 0.3))
bm = bmesh.new(); bm.from_mesh(cabin.data); bm.faces.ensure_lookup_table()
for f in bm.faces:
    f.normal_update(); c = f.calc_center_median(); n = f.normal
    top = lerp_tab(CABIN, c.y)[2]
    glass = False
    if c.y < -0.17 and n.y < -0.1 and n.z < 0.985 and abs(c.x) < 0.6 and c.z > 0.84: glass = True  # windscreen
    if c.y > 0.74 and n.y > 0.08 and n.z < 0.99 and abs(c.x) < 0.5 and c.z > 0.88: glass = True  # rear screen
    if abs(n.x) > 0.55 and 0.87 < c.z < top - 0.035 and -0.5 < c.y < 1.05 and not (0.12 < c.y < 0.22): glass = True  # side DLO, B-pillar gap
    f.material_index = 1 if glass else 0
for f in bm.faces:   # frames: painted faces touching glass become black trim
    if f.material_index == 0 and f.calc_center_median().z > 0.84 and any(lf.material_index == 1 for e in f.edges for lf in e.link_faces):
        f.material_index = 2
for f in bm.faces:
    if f.material_index == 0 and 0.12 < f.calc_center_median().y < 0.22 and abs(f.normal.x) > 0.55: f.material_index = 2
bm.to_mesh(cabin.data); bm.free()
smooth(cabin, 50); parts.append(cabin)

# ---------------- front end ----------------
for sx in (1, -1):
    k = lambda u: (abs(u) - 0.38) / 0.46
    hl_lo = lambda u: 0.468 + 0.035 * k(u)
    hl_hi = lambda u: 0.548 + 0.03 * k(u) - 0.012 * k(u) ** 2
    fo = lambda u, w, sx=sx: front_o(sx * u, w)
    patch('HL_Housing', 'Housing', 0.38, 0.84, hl_lo, hl_hi, 20, 6, fo, FRONT, const(0.002))
    patch('HL_Lens', 'Lens', 0.38, 0.84, hl_lo, hl_hi, 20, 6, fo, FRONT, dome(0.003, 0.016))
    ribbon('HL_DRL', 'HeadLight', [(front_o(sx * u, hl_hi(u) - 0.009), FRONT) for u in lin(0.40, 0.82, 16)], 0.009, 0.005)
    for u in (0.50, 0.63):
        p, nr = cast(front_o(sx * u, (hl_lo(u) + hl_hi(u)) / 2 - 0.004), FRONT)
        bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.029, depth=0.022, location=p + nr * 0.006, rotation=(math.pi / 2, 0, 0))
        ring = bpy.context.active_object; ring.data.materials.append(M['Chrome']); parts.append(ring)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=0.022, location=p + nr * 0.014)
        bulb = bpy.context.active_object; bulb.scale = (1, 0.45, 1); bulb.data.materials.append(M['HeadLight']); parts.append(bulb)
    # outer lower intakes
    patch('Intake', 'Grille', 0.56, 0.83, lambda u: 0.225, lambda u: 0.37 - 0.05 * (u - 0.56) / 0.27, 10, 5,
          lambda u, w, sx=sx: front_o(sx * u, w), FRONT, const(0.0025))
    # side vent ahead of rear wheel
    patch('SideVent', 'Grille', 0.70, 0.98, lambda u: 0.38, lambda u: 0.39 + 0.15 * (u - 0.70) / 0.28, 10, 4,
          side_o(sx), side_d(sx), const(0.0025))
# central grille + slats
g_lo = lambda u: 0.27 + 0.035 * (abs(u) / 0.48) ** 2
g_hi = lambda u: 0.415 - 0.02 * (abs(u) / 0.48) ** 2
patch('Grille', 'Grille', -0.48, 0.48, g_lo, g_hi, 24, 6, front_o, FRONT, const(0.0025))
for z in (0.305, 0.345, 0.385):
    ribbon('Slat', 'Housing', [(front_o(u, z), FRONT) for u in lin(-0.45, 0.45, 18)], 0.007, 0.006)
ribbon('BumperSeam', 'Seam', [(front_o(u, 0.448), FRONT) for u in lin(-0.86, 0.86, 30)], 0.004)
# hood shut lines (from above)
for sx in (1, -1):
    ribbon('HoodSeam', 'Seam', [(top_o(sx * 0.62, y), (0, 0, -1)) for y in lin(-2.02, -0.95, 20)], 0.004)
ribbon('HoodSeam', 'Seam', [(top_o(x, -0.95), (0, 0, -1)) for x in lin(-0.62, 0.62, 20)], 0.004)

# ---------------- doors, handles, sills ----------------
for sx in (1, -1):
    so, sd = side_o(sx), side_d(sx)
    ribbon('DoorSeam', 'Seam', [(so(-0.62, z), sd) for z in lin(0.26, 0.76, 12)], 0.004)
    ribbon('DoorSeam', 'Seam', [(so(0.62 - 0.12 * (z - 0.26) / 0.5, z), sd) for z in lin(0.26, 0.76, 12)], 0.004)
    ribbon('DoorSeam', 'Seam', [(so(y, 0.265), sd) for y in lin(-0.62, 0.62, 16)], 0.004)
    ribbon('Handle', 'Housing', [(so(y, 0.665), sd) for y in lin(0.20, 0.36, 6)], 0.026, 0.004)
    ribbon('Sill', 'Trim', [(so(y, 0.205), sd) for y in lin(-0.80, 0.92, 20)], 0.07, 0.006)
    # arch lips (black flare trim just outside the cut)
    for y in (FA, RA):
        pts = []
        for a in lin(math.radians(6), math.radians(174), 24):
            pts.append((so(y + (R + 0.085) * math.cos(a), R + (R + 0.085) * math.sin(a)), sd))
        ribbon('ArchLip', 'Trim', pts, 0.024, 0.003)
    # mirror: aero cap, glass, arm
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=1, location=(sx * 0.90, -0.60, 0.915))
    cap = bpy.context.active_object; cap.scale = (0.105, 0.062, 0.056); cap.data.materials.append(M['Paint']); parts.append(cap)
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=1, depth=0.006, location=(sx * 0.90, -0.548, 0.915), rotation=(math.pi / 2, 0, 0))
    mg = bpy.context.active_object; mg.scale = (0.088, 0.046, 1); mg.data.materials.append(M['Chrome']); parts.append(mg)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(sx * 0.80, -0.62, 0.875))
    arm = bpy.context.active_object; arm.scale = (0.12, 0.045, 0.02); arm.data.materials.append(M['Trim']); parts.append(arm)

# ---------------- rear end ----------------
ribbon('TrunkSeam', 'Seam', [(top_o(x, 1.48), (0, 0, -1)) for x in lin(-0.64, 0.64, 18)], 0.004)
for sx in (1, -1):
    ribbon('TrunkSeam', 'Seam', [(top_o(sx * 0.64, y), (0, 0, -1)) for y in lin(1.48, 2.14, 12)], 0.004)
    tl_lo = lambda u: 0.705 + 0.01 * (u - 0.30) / 0.48
    tl_hi = lambda u: 0.80 - 0.04 * ((u - 0.30) / 0.48) ** 2
    ro = lambda u, w, sx=sx: rear_o(sx * u, w)
    patch('TailLamp', 'TailLight', 0.30, 0.78, tl_lo, tl_hi, 18, 5, ro, REAR, dome(0.002, 0.008))
    ribbon('TailInner', 'Housing', [(rear_o(sx * u, (tl_lo(u) + tl_hi(u)) / 2), REAR) for u in lin(0.33, 0.75, 12)], 0.007, 0.011)
    for xo in (0.52, 0.60):   # exhaust: chrome tip with dark bore
        bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.042, depth=0.12, location=(sx * xo, 2.24, 0.255), rotation=(math.pi / 2, 0, 0))
        tip = bpy.context.active_object; tip.data.materials.append(M['Chrome']); parts.append(tip)
        bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.034, depth=0.125, location=(sx * xo, 2.243, 0.255), rotation=(math.pi / 2, 0, 0))
        bore = bpy.context.active_object; bore.data.materials.append(M['Grille']); parts.append(bore)
ribbon('LightBar', 'TailLight', [(rear_o(u, 0.785), REAR) for u in lin(-0.30, 0.30, 12)], 0.018, 0.003)
ribbon('RearBumperSeam', 'Seam', [(rear_o(u, 0.585), REAR) for u in lin(-0.86, 0.86, 30)], 0.004)
patch('PlateRecess', 'Trim', -0.26, 0.26, lambda u: 0.46, lambda u: 0.565, 8, 3, rear_o, REAR, const(0.002))
# diffuser + fins
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 2.12, 0.215))
dfp = bpy.context.active_object; dfp.scale = (1.25, 0.34, 0.03); dfp.rotation_euler = (math.radians(-9), 0, 0); dfp.data.materials.append(M['Trim']); parts.append(dfp)
for x in lin(-0.36, 0.36, 5):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x, 2.14, 0.255))
    fin = bpy.context.active_object; fin.scale = (0.012, 0.3, 0.085); fin.data.materials.append(M['Trim']); parts.append(fin)
# front splitter
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, -2.02, 0.2))
spl = bpy.context.active_object; spl.scale = (1.36, 0.2, 0.02); spl.data.materials.append(M['Trim']); parts.append(spl)
bv = spl.modifiers.new('bv', 'BEVEL'); bv.width = 0.008; bv.segments = 2; apply_mod(spl, bv)

# ---------------- arch liners (upper arc only) ----------------
def arc_strip(name, matname, radius, x0, x1, a0, a1, seg, at):
    bm = bmesh.new(); A, B = [], []
    for i in range(seg + 1):
        a = a0 + (a1 - a0) * i / seg
        A.append(bm.verts.new((x0, at[1] + radius * math.cos(a), at[2] + radius * math.sin(a))))
        B.append(bm.verts.new((x1, at[1] + radius * math.cos(a), at[2] + radius * math.sin(a))))
    for i in range(seg): bm.faces.new((A[i], A[i + 1], B[i + 1], B[i]))
    ob = new_obj(name, bm, [matname]); parts.append(ob); return ob
for sx in (1, -1):
    for y in (FA, RA):
        arc_strip('Liner', 'Trim', R + 0.045, sx * 0.50, sx * 0.88, math.radians(2), math.radians(178), 26, (0, y, R))

for o in parts:
    for md in list(o.modifiers): apply_mod(o, md)
for o in parts:
    if o.type == 'MESH' and o.name.startswith(('Cylinder', 'Sphere', 'Cube')): smooth(o, 40)
bpy.ops.object.select_all(action='DESELECT')
for o in parts: o.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.object.join()
body.name = 'BodyMesh'
body_root = bpy.data.objects.new('Body', None); scene.collection.objects.link(body_root)
body.parent = body_root

# ---------------- wheels ----------------
def lathe(name, matname, prof, steps, sign):
    bm = bmesh.new(); rings = []
    for k in range(steps):
        th = 2 * math.pi * k / steps; c, s = math.cos(th), math.sin(th)
        rings.append([bm.verts.new((sign * a, r * c, r * s)) for a, r in prof])
    for k in range(steps):
        A, B = rings[k], rings[(k + 1) % steps]
        for i in range(len(prof) - 1): bm.faces.new((A[i], A[i + 1], B[i + 1], B[i]))
    # orient: the face at the profile's outermost radius must face away from the axle
    imax = max(range(len(prof) - 1), key=lambda i: prof[i][1] + prof[i + 1][1])
    f = [f for f in bm.faces if set(f.verts) == {rings[0][imax], rings[0][imax + 1], rings[1][imax + 1], rings[1][imax]}][0]
    f.normal_update(); c = f.calc_center_median()
    if f.normal.dot(Vector((0, c.y, c.z))) < 0:
        for g in bm.faces: g.normal_flip()
    return new_obj(name, bm, [matname])

TYRE = [(-0.114, 0.236), (-0.121, 0.252), (-0.126, 0.262), (-0.124, 0.282), (-0.122, 0.30), (-0.117, 0.315), (-0.107, 0.325), (-0.094, 0.330)]
for a0, a1 in ((-0.064, -0.054), (-0.022, -0.012), (0.012, 0.022), (0.054, 0.064)):
    TYRE += [(a0, 0.330), (a0, 0.3245), (a1, 0.3245), (a1, 0.330)]
TYRE += [(0.094, 0.330), (0.107, 0.325), (0.117, 0.315), (0.122, 0.30), (0.124, 0.282), (0.126, 0.262), (0.121, 0.252), (0.114, 0.236)]
RIMBARREL = [(-0.112, 0.226), (0.088, 0.226), (0.104, 0.229), (0.112, 0.236), (0.118, 0.238), (0.121, 0.232), (0.118, 0.224)]

def spoke(bm, ang, sign):
    # tapered, concave spoke from hub (r=0.058, inboard) to lip (r=0.222, flush with face)
    pts = []
    for r, a, hw, d in ((0.058, 0.083, 0.017, 0.032), (0.222, 0.112, 0.012, 0.022)):
        for side in (-1, 1):
            for dd in (0, -d):
                t = ang + side * hw / r
                pts.append(bm.verts.new((sign * (a + dd), r * math.cos(t), r * math.sin(t))))
    # pts: hub[(-,0),(-,-d),(+,0),(+,-d)], lip[...]
    h, l = pts[:4], pts[4:]
    quads = [(h[0], h[2], l[2], l[0]), (h[1], l[1], l[3], h[3]), (h[0], l[0], l[1], h[1]), (h[2], h[3], l[3], l[2]), (h[0], h[1], h[3], h[2]), (l[0], l[2], l[3], l[1])]
    for q in quads: bm.faces.new(q)

def arc_block(bm, r0, r1, t0, t1, a0, a1, seg):
    V = []
    for i in range(seg + 1):
        t = t0 + (t1 - t0) * i / seg
        V.append([bm.verts.new((a, r * math.cos(t), r * math.sin(t))) for r in (r0, r1) for a in (a0, a1)])
    for i in range(seg):
        A, B = V[i], V[i + 1]
        for q in ((0, 1, 3, 2), (0, 2, 3, 1)): pass
        bm.faces.new((A[0], A[1], B[1], B[0])); bm.faces.new((A[2], B[2], B[3], A[3]))
        bm.faces.new((A[0], B[0], B[2], A[2])); bm.faces.new((A[1], A[3], B[3], B[1]))
    bm.faces.new((V[0][0], V[0][2], V[0][3], V[0][1])); bm.faces.new((V[-1][0], V[-1][1], V[-1][3], V[-1][2]))

def wheel(name, x, y):
    outer = 1 if x > 0 else -1
    pieces = []
    tyre = lathe('Tyre', 'Rubber', TYRE, 56, outer); smooth(tyre, 35); pieces.append(tyre)
    barrel = lathe('Barrel', 'Rim', RIMBARREL, 56, outer); smooth(barrel, 50); pieces.append(barrel)
    bm = bmesh.new()
    for k in range(5):
        for off in (-0.105, 0.105):
            spoke(bm, 2 * math.pi * k / 5 + off, outer)
    sp = new_obj('Spokes', bm, ['Rim']); make_outside(sp); smooth(sp, 30); pieces.append(sp)
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.066, depth=0.04, location=(outer * 0.088, 0, 0), rotation=(0, math.pi / 2, 0))
    hub = bpy.context.active_object; hub.data.materials.append(M['Rim']); smooth(hub, 30); pieces.append(hub)
    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=0.03, depth=0.012, location=(outer * 0.11, 0, 0), rotation=(0, math.pi / 2, 0))
    cap = bpy.context.active_object; cap.data.materials.append(M['Chrome']); smooth(cap, 30); pieces.append(cap)
    for k in range(5):
        a = 2 * math.pi * k / 5 + math.pi / 5
        bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.0105, depth=0.016, location=(outer * 0.112, 0.046 * math.cos(a), 0.046 * math.sin(a)), rotation=(0, math.pi / 2, 0))
        nut = bpy.context.active_object; nut.data.materials.append(M['Chrome']); pieces.append(nut)
    bpy.ops.mesh.primitive_cylinder_add(vertices=40, radius=0.185, depth=0.026, location=(-outer * 0.005, 0, 0), rotation=(0, math.pi / 2, 0))
    disc = bpy.context.active_object; disc.data.materials.append(M['Disc']); smooth(disc, 30); pieces.append(disc)
    bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.09, depth=0.05, location=(outer * 0.015, 0, 0), rotation=(0, math.pi / 2, 0))
    hat = bpy.context.active_object; hat.data.materials.append(M['Disc']); smooth(hat, 30); pieces.append(hat)
    for p in pieces:
        for md in list(p.modifiers): apply_mod(p, md)
    bpy.ops.object.select_all(action='DESELECT')
    for p in pieces: p.select_set(True)
    bpy.context.view_layer.objects.active = tyre
    bpy.ops.object.join(); tyre.name = 'WheelMesh_' + name
    root = bpy.data.objects.new('Wheel_' + name, None); scene.collection.objects.link(root)
    root.location = (x, y, R)
    tyre.parent = root
    # caliper: separate node at wheel centre, straddles the disc ahead-and-above the hub, does not spin
    bm = bmesh.new()
    arc_block(bm, 0.148, 0.207, math.radians(108), math.radians(162), -outer * 0.03 if outer > 0 else -0.03, outer * 0.045 if outer > 0 else 0.03, 10)
    cal = new_obj('Caliper_' + name, bm, ['Caliper']); make_outside(cal)
    bvc = cal.modifiers.new('bv', 'BEVEL'); bvc.width = 0.008; bvc.segments = 2; apply_mod(cal, bvc); smooth(cal, 30)
    cal.location = (x, y, R)

for name, x, y in [('FL', HT, FA), ('FR', -HT, FA), ('RL', HT, RA), ('RR', -HT, RA)]:
    wheel(name, x, y)

tris = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == 'MESH')
print('POLYS', tris)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', export_yup=True, export_apply=True)

# preview renders (front 3/4 and rear 3/4)
world = bpy.data.worlds.new('w'); scene.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.6, 0.66, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
bpy.ops.object.light_add(type='SUN', location=(0, 0, 10)); sun = bpy.context.active_object
sun.rotation_euler = (math.radians(45), math.radians(15), math.radians(40)); sun.data.energy = 4
bpy.ops.mesh.primitive_plane_add(size=40); pl = bpy.context.active_object; pl.data.materials.append(mat('Ground', (0.25, 0.25, 0.25), 0, 0.85))
scene.render.engine = 'BLENDER_EEVEE_NEXT'
scene.render.resolution_x = 960; scene.render.resolution_y = 540
bpy.ops.object.camera_add(); cam = bpy.context.active_object; scene.camera = cam; cam.data.lens = 40
for tag, loc in (('', (3.6, -5.0, 1.35)), ('_rear', (-3.4, 5.2, 1.5))):
    cam.location = loc
    d = Vector((0, 0, 0.55)) - Vector(loc)
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = OUT_PREVIEW + tag + '.png'
    bpy.ops.render.render(write_still=True)
