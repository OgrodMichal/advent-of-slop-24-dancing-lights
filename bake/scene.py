"""Path-traces the fjord village as separate light layers. Usage: scene.py OUT WIDTH SAMPLES [layer ...]"""
import bpy, sys, math, random, time
import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

OUT, WIDTH, SAMPLES = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
LAYERS = sys.argv[4:] or ['left', 'front', 'right', 'back', 'lamps', 'sky']
rng = np.random.default_rng(24)
random.seed(24)

# Image plane: x/y in [-0.9, 0.9], z/y in [YB, YT]; camera looks along +Y, no pitch, so the horizon is exactly z=0.
XH, YB, YT = 0.9, -0.304, 0.34
CAM_H = 5.2

bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene

# ---------------------------------------------------------------- noise
def lattice(n=512, seed=0):
    return np.random.default_rng(seed).random((n, n)).astype(np.float32)
LAT = [lattice(seed=s) for s in range(16)]
def vnoise(x, y, k=0):
    L = LAT[k % 16]; n = L.shape[0]
    xi = np.floor(x).astype(int); yi = np.floor(y).astype(int)
    fx = x - xi; fy = y - yi
    fx = fx*fx*fx*(fx*(fx*6-15)+10); fy = fy*fy*fy*(fy*(fy*6-15)+10)
    a = L[yi % n, xi % n]; b = L[yi % n, (xi+1) % n]; c = L[(yi+1) % n, xi % n]; d = L[(yi+1) % n, (xi+1) % n]
    return (a+(b-a)*fx)*(1-fy) + (c+(d-c)*fx)*fy
def fbm(x, y, oct=5, k=0, gain=.5):
    s = 0; a = .5;
    for i in range(oct):
        s = s + a*(vnoise(x, y, k+i)*2-1); x, y = 1.6*x+1.2*y+7.1, -1.2*x+1.6*y+3.7; a *= gain
    return s
def ridged(x, y, oct=8, k=0):
    s = 0; a = .5; w = 1.
    for i in range(oct):
        n = 1-np.abs(vnoise(x, y, k+i)*2-1); n = n*n*w; w = np.clip(n*1.9, 0, 1)
        s = s + a*n; x, y = 1.62*x+1.18*y+5.3, -1.18*x+1.62*y+9.2; a *= .5
    return s
def sstep(a, b, x):
    t = np.clip((x-a)/(b-a), 0, 1); return t*t*(3-2*t)

# ---------------------------------------------------------------- terrain height (metres)
def shore_y(x):      # far shoreline
    return 118 + 16*np.sin(x*.021+.6) + 9*np.sin(x*.057+2) + 5*np.sin(x*.13) + .0011*x*x*np.where(x < 0, -.25, .1)
PEAKS = [  # x, y, height, radius
    (-1500, 2300, 1010, 1050), (-620, 2900, 760, 800), (260, 3300, 640, 900), (1080, 2350, 900, 900), (2150, 2500, 1080, 1100),
    (-2500, 2300, 930, 1000), (-90, 5200, 1000, 1500), (3300, 3800, 1100, 1500), (-3600, 4200, 1200, 1700)]
def height(x, y):
    wx = x + 170*fbm(x/700, y/700, 4, 2); wy = y + 170*fbm(x/700+9, y/700+4, 4, 5)
    m = np.zeros_like(x)
    for px, py, h, r in PEAKS:
        d = np.sqrt((wx-px)**2+(wy-py)**2)/r
        m = np.maximum(m, h*np.clip(1-d, 0, None)**1.02)
    r = ridged(wx/620, wy/620, 9, 1)
    mount = .63*m*(.62+.62*r) + 34*(ridged(wx/150, wy/150, 7, 6)-.45)*sstep(60, 260, m) + 7*(ridged(wx/38, wy/38, 5, 3)-.4)*sstep(60, 260, m) + 26*fbm(x/90, y/90, 5, 3)*sstep(30, 300, m)
    s = y - shore_y(x)
    land = 1.5*sstep(-3, 7, s) + 7*sstep(4, 85, s) + 26*sstep(70, 420, s) + 55*sstep(300, 1300, s) - 3*sstep(4, -12, s)
    land = land + (1.1*fbm(x/22, y/22, 4, 6) + 4*fbm(x/90, y/90, 3, 8)*sstep(30, 160, s))*sstep(-2, 12, s)
    land = land + .5*ridged(x/6, y/6, 4, 4)*sstep(-6, 0, s)*sstep(9, 2, s)      # rocky water's edge
    return land + mount*sstep(100, 900, s)
def near_height(x, y):  # the bank we stand on
    e = 9.5 + 2.0*np.sin(x*.21+1) + 1.4*np.sin(x*.47) + .05*np.abs(x)**1.45
    d = e - y
    h = -1.2 + 2.6*sstep(-3, 5, d) + 1.0*sstep(3, 12, d)
    rocks = ridged(x/3.1, y/3.1, 6, 7)
    return h + .95*(rocks-.35)*sstep(-3.5, -.5, d)*sstep(7, 1, d) + .22*fbm(x/3, y/3, 5, 9)

def grid_mesh(name, X, Y, Z, mat):
    nr, na = X.shape
    co = np.stack([X, Y, Z], -1).reshape(-1, 3).astype(np.float32)
    i = np.arange(nr*na).reshape(nr, na)
    f = np.stack([i[:-1, :-1], i[:-1, 1:], i[1:, 1:], i[1:, :-1]], -1).reshape(-1, 4)
    me = bpy.data.meshes.new(name); me.vertices.add(len(co)); me.vertices.foreach_set('co', co.ravel())
    me.loops.add(f.size); me.loops.foreach_set('vertex_index', f.ravel().astype(np.int32))
    me.polygons.add(len(f)); me.polygons.foreach_set('loop_start', np.arange(0, f.size, 4, dtype=np.int32))
    me.polygons.foreach_set('use_smooth', np.ones(len(f), bool))
    me.update(); me.validate(); me.materials.append(mat)
    o = bpy.data.objects.new(name, me); S.collection.objects.link(o); return o

def poly_mesh(name, verts, faces, mats, fm=None, smooth=False, link=True):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(map(float, v)) for v in verts], [], faces);
    for m in mats: me.materials.append(m)
    if fm is not None: me.polygons.foreach_set('material_index', np.array(fm, np.int32))
    if smooth: me.polygons.foreach_set('use_smooth', np.ones(len(faces), bool))
    me.update(); o = bpy.data.objects.new(name, me)
    if link: S.collection.objects.link(o)
    return o

# ---------------------------------------------------------------- materials
def mat(name, col, rough=.8, spec=.3):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*col, 1); b.inputs['Roughness'].default_value = rough
    b.inputs['Specular IOR Level'].default_value = spec; return m
def emis(name, col, s):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (.02, .02, .02, 1)
    b.inputs['Emission Color'].default_value = (*col, 1); b.inputs['Emission Strength'].default_value = s
    if name.startswith('win'):   # rooms are uneven: a lamp somewhere, curtains, furniture
        nt = m.node_tree; N = nt.nodes; L = nt.links; tc = N.new('ShaderNodeNewGeometry'); n = N.new('ShaderNodeTexNoise')
        n.inputs['Scale'].default_value = 1.9; n.inputs['Detail'].default_value = 3; L.new(tc.outputs['Position'], n.inputs['Vector'])
        mr = N.new('ShaderNodeMapRange'); mr.inputs['From Min'].default_value = .34; mr.inputs['From Max'].default_value = .66; L.new(n.outputs['Fac'], mr.inputs['Value'])
        mx = N.new('ShaderNodeMix'); mx.data_type = 'RGBA'; L.new(mr.outputs[0], mx.inputs[0])
        mx.inputs[6].default_value = (col[0]*.16, col[1]*.10, col[2]*.06, 1); mx.inputs[7].default_value = (*col, 1); L.new(mx.outputs[2], b.inputs['Emission Color'])
    return m

def terrain_mat():
    m = mat('terrain', (.8, .82, .86), .75, .2); nt = m.node_tree; N = nt.nodes; L = nt.links; b = N['Principled BSDF']
    geo = N.new('ShaderNodeNewGeometry'); sep = N.new('ShaderNodeSeparateXYZ'); L.new(geo.outputs['Normal'], sep.inputs[0])
    pos = N.new('ShaderNodeSeparateXYZ'); L.new(geo.outputs['Position'], pos.inputs[0])
    def noise(scale, detail=8, rough=.6):
        n = N.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = scale; n.inputs['Detail'].default_value = detail
        n.inputs['Roughness'].default_value = rough; L.new(geo.outputs['Position'], n.inputs['Vector']); return n.outputs['Fac']
    def math_(op, a, c, d=None):
        n = N.new('ShaderNodeMath'); n.operation = op
        for i, v in enumerate((a, c, d)):
            if v is None: continue
            if isinstance(v, (int, float)): n.inputs[i].default_value = v
            else: L.new(v, n.inputs[i])
        return n.outputs[0]
    def ramp(v, a, c):
        n = N.new('ShaderNodeMapRange'); n.interpolation_type = 'SMOOTHSTEP'; L.new(v, n.inputs['Value'])
        n.inputs['From Min'].default_value = a; n.inputs['From Max'].default_value = c; return n.outputs['Result']
    slope = math_('ADD', sep.outputs['Z'], math_('MULTIPLY', math_('SUBTRACT', noise(.03, 14, .70), .5), .62))
    slope = math_('ADD', slope, math_('MULTIPLY', math_('SUBTRACT', noise(.9, 6), .5), .16))
    snow = ramp(slope, .50, .63)
    wet = ramp(math_('ADD', pos.outputs['Z'], math_('MULTIPLY', noise(1.3, 4), .5)), .5, .85)   # tide line stays bare
    snow = math_('MULTIPLY', snow, wet)
    rock = N.new('ShaderNodeMix'); rock.data_type = 'RGBA'; L.new(noise(.25, 10), rock.inputs[0])
    rock.inputs[6].default_value = (.018, .019, .022, 1); rock.inputs[7].default_value = (.10, .095, .09, 1)
    mx = N.new('ShaderNodeMix'); mx.data_type = 'RGBA'; L.new(snow, mx.inputs[0]); L.new(rock.outputs[2], mx.inputs[6])
    mx.inputs[7].default_value = (.80, .83, .87, 1); L.new(mx.outputs[2], b.inputs['Base Color'])
    bump = N.new('ShaderNodeBump'); bump.inputs['Strength'].default_value = .5; bump.inputs['Distance'].default_value = .12
    L.new(math_('ADD', noise(2.2, 10, .62), math_('MULTIPLY', noise(.4, 3), 2.)), bump.inputs['Height']); L.new(bump.outputs[0], b.inputs['Normal'])
    return m
def water_mat():
    m = bpy.data.materials.new('water'); m.use_nodes = True; nt = m.node_tree; N = nt.nodes; L = nt.links; b = N['Principled BSDF']
    b.inputs['Base Color'].default_value = (.002, .004, .006, 1); b.inputs['Roughness'].default_value = .035; b.inputs['IOR'].default_value = 1.333
    geo = N.new('ShaderNodeNewGeometry'); mp = N.new('ShaderNodeMapping'); L.new(geo.outputs['Position'], mp.inputs[0]); mp.inputs['Scale'].default_value = (.55, 1, 1)
    a = N.new('ShaderNodeTexNoise'); a.inputs['Scale'].default_value = .55; a.inputs['Detail'].default_value = 5; a.inputs['Roughness'].default_value = .52
    L.new(mp.outputs[0], a.inputs['Vector'])
    bump = N.new('ShaderNodeBump'); bump.inputs['Strength'].default_value = 1; bump.inputs['Distance'].default_value = .055
    L.new(a.outputs['Fac'], bump.inputs['Height']); L.new(bump.outputs[0], b.inputs['Normal']); return m
def wood(name, col):
    m = mat(name, col, .7, .25); nt = m.node_tree; N = nt.nodes; L = nt.links; b = N['Principled BSDF']
    tc = N.new('ShaderNodeTexCoord'); w = N.new('ShaderNodeTexWave'); w.bands_direction = 'X'; w.inputs['Scale'].default_value = 1.6
    w.inputs['Distortion'].default_value = .3; L.new(tc.outputs['Object'], w.inputs['Vector'])
    n = N.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = 1.7; n.inputs['Detail'].default_value = 8; L.new(tc.outputs['Object'], n.inputs['Vector'])
    mr = N.new('ShaderNodeMapRange'); mr.inputs['To Min'].default_value = .5; mr.inputs['To Max'].default_value = 1.35; L.new(n.outputs['Fac'], mr.inputs['Value'])
    hs = N.new('ShaderNodeHueSaturation'); hs.inputs['Color'].default_value = (*col, 1); L.new(mr.outputs[0], hs.inputs['Value']); L.new(hs.outputs[0], b.inputs['Base Color'])
    bp = N.new('ShaderNodeBump'); bp.inputs['Distance'].default_value = .02; L.new(w.outputs['Fac'], bp.inputs['Height']); L.new(bp.outputs[0], b.inputs['Normal']); return m

M_T, M_W = terrain_mat(), water_mat()
RED, OCHRE, WHITE, DARK = wood('red', (.27, .028, .018)), wood('ochre', (.42, .22, .05)), wood('white', (.62, .61, .58)), wood('dark', (.05, .035, .025))
GREY = wood('grey', (.17, .19, .2))
SNOW = mat('snow', (.82, .85, .89), .7, .2); TRIM = mat('trim', (.68, .67, .64), .6); STONE = mat('stone', (.09, .09, .09), .9)
BARK = mat('bark', (.035, .025, .018), .9); NEEDLE = mat('needle', (.014, .026, .016), .7)
WINS = [emis('win%d' % i, c, s) for i, (c, s) in enumerate([((1, .52, .2), 6), ((1, .6, .28), 4), ((1, .45, .15), 3.2), ((1, .68, .4), 7)])]
WOFF = mat('winoff', (.01, .012, .015), .08, .6); LAMP = emis('lamp', (1, .56, .22), 90)

# ---------------------------------------------------------------- geometry: terrain + water
q = WIDTH/3072
na, nr = int(2300*q)+200, int(1700*q)+150
ang = np.linspace(-1.12, 1.12, na); r = np.interp(np.linspace(0, 1, nr), [0, .36, .52, .9, 1], [math.log(v) for v in (70, 330, 1150, 3700, 8000)]); r = np.exp(r)
A, R = np.meshgrid(np.tan(ang*.86), r); X = A*R; Y = R; _z = height(X, Y); _v = np.abs(A) < XH; print('skyline', float(((_z-CAM_H)/Y)[_v].max()), 'limit', YT, flush=True)
grid_mesh('land', X, Y, height(X, Y), M_T)
xs = np.linspace(-32, 32, int(1500*q)+100); ys = np.linspace(-6, 20, int(800*q)+60); X, Y = np.meshgrid(xs, ys)
grid_mesh('bank', X, Y, near_height(X, Y), M_T)
# a ring of terrain behind us does not matter for the picture
poly_mesh('water', [(-3000, -40, 0), (3000, -40, 0), (3000, 2500, 0), (-3000, 2500, 0)], [(0, 1, 2, 3)], [M_W])

def H(x, y): return float(height(np.array([[float(x)]]), np.array([[float(y)]]))[0, 0])

# ---------------------------------------------------------------- houses
class Geo:
    def __init__(s): s.v = []; s.f = []; s.m = []; s.mats = []
    def mi(s, m):
        if m not in s.mats: s.mats.append(m)
        return s.mats.index(m)
    def quad(s, pts, m):
        i = len(s.v); s.v += pts; s.f.append(tuple(range(i, i+len(pts)))); s.m.append(s.mi(m))
    def box(s, a, b, m):
        x0, y0, z0 = a; x1, y1, z1 = b
        P = [(x0,y0,z0),(x1,y0,z0),(x1,y1,z0),(x0,y1,z0),(x0,y0,z1),(x1,y0,z1),(x1,y1,z1),(x0,y1,z1)]; i = len(s.v); s.v += P
        for f in [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)]: s.f.append(tuple(i+k for k in f)); s.m.append(s.mi(m))
    def obj(s, name, loc, rot):
        o = poly_mesh(name, s.v, s.f, s.mats, s.m); o.location = loc; o.rotation_euler = (0, 0, rot); return o

def window(g, cx, cz, w, h, plane, axis, sgn, lit):
    m = random.choice(WINS) if lit else WOFF
    def P(u0, z0, u1, z1, d0, d1, mt):
        lo, hi = sorted((plane+sgn*d0, plane+sgn*d1))
        if axis == 'y': g.box((u0, lo, z0), (u1, hi, z1), mt)
        else: g.box((lo, u0, z0), (hi, u1, z1), mt)
    P(cx-w/2, cz-h/2, cx+w/2, cz+h/2, .0, .02, m)
    t = .09
    for (a, b, c, d) in [(cx-w/2-t, cz-h/2-t, cx-w/2, cz+h/2+t), (cx+w/2, cz-h/2-t, cx+w/2+t, cz+h/2+t), (cx-w/2, cz-h/2-t, cx+w/2, cz-h/2), (cx-w/2, cz+h/2, cx+w/2, cz+h/2+t),
                         (cx-.025, cz-h/2, cx+.025, cz+h/2), (cx-w/2, cz+h*.12-.025, cx+w/2, cz+h*.12+.025)]:
        P(a, b, c, d, .0, .07, TRIM)
    P(cx-w/2-t, cz-h/2-t, cx+w/2+t, cz-h/2-t+.07, .07, .16, SNOW)

def house(x, y, rot, L=9, W=6.5, h=3, pitch=.85, col=RED, floors=1, lit=.75, stilts=False, chimney=True, z=None):
    g = Geo(); hx, hy = L/2, W/2; H0 = h*floors; rh = hy*pitch
    base = 0
    g.box((-hx-.05, -hy-.05, -2.5), (hx+.05, hy+.05, .25), STONE if not stilts else DARK)
    g.quad([(-hx,-hy,.2),(hx,-hy,.2),(hx,-hy,H0),(-hx,-hy,H0)], col); g.quad([(hx,hy,.2),(-hx,hy,.2),(-hx,hy,H0),(hx,hy,H0)], col)
    g.quad([(hx,-hy,.2),(hx,hy,.2),(hx,hy,H0),(hx,0,H0+rh),(hx,-hy,H0)], col); g.quad([(-hx,hy,.2),(-hx,-hy,.2),(-hx,-hy,H0),(-hx,0,H0+rh),(-hx,hy,H0)], col)
    for sx in (-1, 1):
        for sy in (-1, 1): g.box((sx*hx-.09, sy*hy-.09, .2), (sx*hx+.09, sy*hy+.09, H0), TRIM)
    # roof slab, then a lumpy snow blanket over it
    ov, eo = .45, .5
    for sy in (-1, 1):
        def pr(u, z0): return (sy*(hy+eo)*(1-u), H0-eo*pitch+(rh+eo*pitch)*u+z0)
        a0, a1, b0, b1 = pr(0, 0), pr(1, 0), pr(0, .14), pr(1, .14)
        X0, X1 = -hx-ov, hx+ov
        g.quad([(X0,*a0),(X1,*a0),(X1,*a1),(X0,*a1)], DARK); g.quad([(X0,*a0),(X1,*a0),(X1,*b0),(X0,*b0)], TRIM)
        for X_ in (X0, X1): g.quad([(X_,*a0),(X_,*a1),(X_,*b1),(X_,*b0)], TRIM)
        nu, nx = 9, int(L*2.5); idx = {}; ph = random.random()*9; off = len(g.v)
        for i in range(nu+1):
            for j in range(nx+1):
                u = i/nu; e = min(j, nx-j)/nx*L; xx = X0-.05+(X1-X0+.1)*j/nx
                t = .36*min(1, .35+e*1.6)*min(1, .3+u*5)+.07*math.sin(xx*1.3+ph)*math.sin(u*4+ph)+(-.05*(1-math.cos(max(0, u-.8)*7)))
                yy, zz = pr(u-(.03 if i == 0 else 0), .14+max(.06, t)); g.v.append((xx, yy, zz))
        for i in range(nu):
            for j in range(nx):
                k = off+i*(nx+1)+j; g.f.append((k, k+1, k+nx+2, k+nx+1)); g.m.append(g.mi(SNOW))
        for j in range(nx):  # front lip
            k = off+j; x0_, x1_ = g.v[k][0], g.v[k+1][0]; g.quad([(x0_,*b0),(x1_,*b0),g.v[k+1],g.v[k]], SNOW)
        for jj in (0, nx):
            for i in range(nu):
                k = off+i*(nx+1)+jj; k2 = k+nx+1; g.quad([(g.v[k][0],*pr(i/nu,.14)),(g.v[k][0],*pr((i+1)/nu,.14)),g.v[k2],g.v[k]], SNOW)
    if chimney:
        cx = random.uniform(-.25, .25)*L; top = H0+rh+1.0
        g.box((cx-.35, -.35, H0+rh-.8), (cx+.35, .35, top), STONE); g.box((cx-.4, -.4, top), (cx+.4, .4, top+.22), SNOW)
    for fl in range(floors):
        n = max(2, int(L/2.6)); zc = fl*h+1.75; door = random.randrange(n) if fl == 0 else -1
        for i in range(n):
            c = -hx+L*(i+.5)/n
            for sg in (-1, 1):
                if i == door and sg == -1:
                    g.box((c-.5, -hy-.06, .2), (c+.5, -hy, 2.3), DARK if col is not DARK else TRIM); continue
                window(g, c, zc, 1.0, 1.25, sg*hy, 'y', sg, random.random() < lit)
        for sg in (-1, 1):
            for c in (-W*.23, W*.23): window(g, c, zc, .95, 1.25, sg*hx, 'x', sg, random.random() < lit)
    for sg in (-1, 1): window(g, 0, H0+rh*.36, .8, .95, sg*hx, 'x', sg, random.random() < lit*.8)
    if stilts:
        g.box((-hx-1.2, -hy-2.4, -.12), (hx+1.2, hy, .1), DARK); g.box((-hx-1.2, -hy-2.4, .1), (hx+1.2, -hy-1.3, .24), SNOW)
        for px in np.linspace(-hx-1, hx+1, 6):
            for py in (-hy-2.2, -hy, 0, hy): g.box((px-.13, py-.13, -4.5), (px+.13, py+.13, 0), DARK)
    zz = z if z is not None else H(x, y)+.35
    g.obj('house', (x, y, zz), rot); return zz

houses = []
def place(x, dy, rot, **k):
    y = float(shore_y(np.array(float(x))))+dy; houses.append((x, y, max(k.get('L', 9), 8))); return house(x, y, rot, **k), y
# rorbuer on stilts along the water
for x, rot, L, c in [(-47, .06, 9, RED), (-33, 1.62, 9.5, RED), (-20, -.05, 8.5, OCHRE), (13, 1.5, 9.5, RED), (25, .08, 9, RED), (38, 1.66, 8.5, WHITE), (54, -.08, 10, RED), (-68, 1.5, 9, RED)]:
    place(x, -1.5, rot, L=L, W=6.2, h=2.9, col=c, stilts=True, z=1.55)
for x, dy, rot, L, c, fl in [(-58, 17, .2, 10, WHITE, 2), (-38, 20, -.12, 9, RED, 1), (-24, 24, 1.45, 10, GREY, 2), (-7, 17, .1, 9, WHITE, 1), (9, 25, -.1, 11, OCHRE, 2), (30, 21, 1.7, 9, RED, 1),
                             (46, 24, .1, 10, WHITE, 2), (66, 18, -.2, 9, RED, 1), (84, 14, .2, 9, OCHRE, 1), (-82, 16, .1, 9, RED, 1), (-46, 44, .3, 9, OCHRE, 1), (-14, 50, .15, 9, RED, 1), (58, 47, -.25, 10, RED, 2),
                             (36, 52, .3, 9, WHITE, 1), (-100, 24, -.2, 10, WHITE, 2), (104, 22, .1, 9, RED, 1), (-72, 52, .1, 9, RED, 1), (84, 50, .1, 9, GREY, 1)]:
    place(x, dy, rot, L=L, W=6.8, h=2.75, col=c, floors=fl, lit=.62)

def church(x, dy):
    y = float(shore_y(np.array(float(x))))+dy; houses.append((x, y, 20)); z = H(x, y)+.4
    house(x, y, 1.571, L=17, W=8.5, h=5.4, pitch=1.15, col=WHITE, lit=0, chimney=False, z=z)
    g = Geo(); t = 2.3
    g.box((-t, -t, -2), (t, t, 12), WHITE)
    for sx in (-1, 1):
        for sy in (-1, 1): g.box((sx*t-.12, sy*t-.12, 0), (sx*t+.12, sy*t+.12, 12), TRIM)
    g.box((-t-.3, -t-.3, 12), (t+.3, t+.3, 12.35), SNOW)
    P = [(-t-.15,-t-.15,12.35),(t+.15,-t-.15,12.35),(t+.15,t+.15,12.35),(-t-.15,t+.15,12.35)]; ap = (0, 0, 23)
    for i in range(4): g.quad([P[i], P[(i+1) % 4], ap], SNOW if i in (1, 2) else GREY)
    g.box((-.05, -.05, 22.8), (.05, .05, 25), DARK); g.box((-.5, -.05, 24), (.5, .05, 24.15), DARK)
    window(g, 0, 9.6, 1.0, 1.9, -t, 'y', -1, True); window(g, 0, 5.4, 1.0, 1.9, -t, 'y', -1, True); g.box((-.8, -t-.08, 0), (.8, -t, 2.7), DARK)
    for c in (-1, 1): window(g, 0, 9.6, 1.0, 1.9, c*t, 'x', c, True)
    g.obj('tower', (x, y-9.6, z), 0)
    g = Geo()
    for i in range(5):
        for sg in (-1, 1): window(g, -5.5+i*2.9, 3.0, .95, 2.5, sg*4.25, 'y', sg, True)
    g.obj('cw', (x, y, z), 1.571)
church(-1, 66)

# street lamps
for x, dy in [(-55, 9), (-28, 11), (0, 9.5), (19, 12), (43, 11), (70, 10), (-15, 36), (22, 38), (3, 46), (-88, 10), (95, 14), (-60, 34), (48, 38)]:
    y = float(shore_y(np.array(float(x))))+dy; z = H(x, y); g = Geo()
    g.box((-.06, -.06, 0), (.06, .06, 5), DARK); g.box((-.05, -.8, 4.95), (.05, 0, 5.05), DARK); g.box((-.16, -1.0, 4.82), (.16, -.6, 4.94), LAMP); g.box((-.2, -1.05, 4.94), (.2, -.55, 5.1), SNOW)
    g.obj('lamp', (x, y, z), 0)
# a jetty and two moored boats
g = Geo(); g.box((-1.3, -26, -.1), (1.3, 6, .12), DARK); g.box((-1.1, -25.8, .12), (1.1, 6, .26), SNOW)
for py in np.arange(-25, 6, 3.4):
    for px in (-1.2, 1.2): g.box((px-.14, py-.14, -4), (px+.14, py+.14, .9), DARK); g.box((px-.16, py-.16, .9), (px+.16, py+.16, 1.02), SNOW)
jy = float(shore_y(np.array(-6.))); g.obj('jetty', (-6, jy, 1.0), .08)
def boat(x, y, rot, s, c):
    g = Geo(); n = 12; rows = []
    for i in range(n+1):
        u = i/n; w = 1.35*math.sin(math.pi*min(1, (u*.86+.14)))**.6*(1 if u < .5 else (1-((u-.5)*2)**2.6)); zt = 1.0+.75*u**3
        rows.append([(-w, 8*u-4, zt), (-w*.72, 8*u-4, .1), (0, 8*u-4, -.45), (w*.72, 8*u-4, .1), (w, 8*u-4, zt)])
    for i in range(n):
        for j in range(4): g.quad([rows[i][j], rows[i][j+1], rows[i+1][j+1], rows[i+1][j]], c)
        g.quad([(rows[i][0][0]*.93, rows[i][0][1], rows[i][0][2]-.12), (rows[i][4][0]*.93, rows[i][4][1], rows[i][4][2]-.12), (rows[i+1][4][0]*.93, rows[i+1][4][1], rows[i+1][4][2]-.12), (rows[i+1][0][0]*.93, rows[i+1][0][1], rows[i+1][0][2]-.12)], SNOW)
    g.quad(rows[0], c); g.box((-.8, -2.6, .9), (.8, -.2, 2.7), TRIM); g.box((-.95, -2.8, 2.7), (.95, 0, 2.95), SNOW)
    window(g, 0, 2.15, 1.1, .6, -.2, 'y', 1, False);
    for c_ in (-1, 1): window(g, -1.4, 2.15, 1.4, .6, c_*.8, 'x', c_, False)
    g.box((-.05, -.6, 2.9), (.05, -.5, 6), DARK); o = g.obj('boat', (x, y, 0), rot); o.scale = (s, s, s)
boat(-1.8, jy-15, .1, 1.05, WHITE); boat(-11, jy-9, .06, .85, RED); boat(31, float(shore_y(np.array(31.)))-22, 1.2, .95, GREY)

# ---------------------------------------------------------------- trees
def spruce(seed):
    R = random.Random(seed); h = 1.; g = Geo(); g.mi(NEEDLE); g.mi(SNOW); g.mi(BARK)
    for k in range(6):
        a, b = k/6*2*math.pi, (k+1)/6*2*math.pi; r0 = .016
        g.quad([(r0*math.cos(a), r0*math.sin(a), -.05), (r0*math.cos(b), r0*math.sin(b), -.05), (0, 0, 1)], BARK)
    z = .07; w = R.uniform(.17, .22)
    while z < .985:
        ln0 = w*(1-z)**.8+.012; n = max(5, int(15*(1-z)+4)); ph = R.random()*6
        for i in range(n):
            a = ph+i/n*2*math.pi+R.uniform(-.2, .2); ln = ln0*R.uniform(.7, 1.12); ca, sa = math.cos(a), math.sin(a)
            droop = -.30*ln-.02*(1-z); segs = 5; wd = ln*.27+.004; prev = None
            for sgi in range(segs+1):
                u = sgi/segs; rr = ln*u; zz = z+R.uniform(-.002, .002)+droop*u**1.3+.05*ln*u**4
                ww = wd*(1-u)**.6*(1 if sgi % 2 else .55)*(.35+u if u < .5 else 1);
                L_ = (rr*ca-ww*sa, rr*sa+ww*ca, zz-.35*ww); C_ = (rr*ca, rr*sa, zz+.10*ww); R_ = (rr*ca+ww*sa, rr*sa-ww*ca, zz-.35*ww)
                if prev:
                    g.quad([prev[0], prev[1], C_, L_], NEEDLE); g.quad([prev[1], prev[2], R_, C_], NEEDLE)
                    if R.random() < .72 and .15 < u:
                        up = .006; f = .72
                        def s_(p, c): return (c[0]+(p[0]-c[0])*f, c[1]+(p[1]-c[1])*f, c[2]+(p[2]-c[2])*f+up)
                        t = lambda c: (c[0], c[1], c[2]+up*1.6)
                        g.quad([s_(prev[0], prev[1]), t(prev[1]), t(C_), s_(L_, C_)], SNOW); g.quad([t(prev[1]), s_(prev[2], prev[1]), s_(R_, C_), t(C_)], SNOW)
                prev = (L_, C_, R_)
        z += R.uniform(.020, .032)*(1.25-z*.6)
    return poly_mesh('spruce%d' % seed, g.v, g.f, g.mats, g.m, link=False).data
SP = [spruce(i) for i in range(5)]
def tree(x, y, z, h):
    o = bpy.data.objects.new('t', random.choice(SP)); S.collection.objects.link(o); o.location = (x, y, z-.1)
    o.scale = (h*random.uniform(.85, 1.2), h*random.uniform(.85, 1.2), h); o.rotation_euler = (random.uniform(-.03, .03), random.uniform(-.03, .03), random.random()*6.3)
cand = 16000; tx = rng.uniform(-1, 1, cand); td = rng.random(cand)**1.7*620+6; ty = shore_y(tx*.95*(td+120))+td; tx = tx*.95*(td+120)
dens = vnoise(tx/45, ty/45, 11)*.6+vnoise(tx/140, ty/140, 12)*.55; tz = height(tx[None], ty[None])[0]; cnt = 0
village = (np.abs(tx) < 112) & (td < 62)
for x, y, z, d, s, v in zip(tx, ty, tz, dens, td, village):
    if z < 1.4 or z > 210: continue
    if d < (.80 if v else .60+.10*math.sin(x*.045+y*.02)): continue
    if any((x-hx)**2+(y-hy)**2 < (hl*.95)**2 for hx, hy, hl in houses): continue
    if abs(x+1) < 8 and y < houses[-1][1] and s < 70: continue
    tree(x, y, z, random.uniform(5, 14)*(.7 if v else 1)); cnt += 1
print('trees', cnt, flush=True)
# two tall spruces close to us, framing the left and right edges
for x, y, h in [(-13.8, 15.2, 10.5), (-17.5, 17, 13), (-20.5, 18.5, 11), (19, 18.5, 9.5), (22.5, 20, 12.5)]:
    pass

# ---------------------------------------------------------------- camera, light layers
cd = bpy.data.cameras.new('c'); cam = bpy.data.objects.new('c', cd); S.collection.objects.link(cam); S.camera = cam
cam.location = (0, 0, CAM_H); cam.rotation_euler = (math.pi/2, 0, 0); cd.sensor_fit = 'HORIZONTAL'; cd.sensor_width = 36; cd.lens = 36/(2*XH); cd.clip_end = 30000; cd.clip_start = .1
cd.shift_y = (YB+YT)/2/(2*XH)
S.render.resolution_x = WIDTH; S.render.resolution_y = round(WIDTH*(YT-YB)/(2*XH)/2)*2; S.render.resolution_percentage = 100
S.render.engine = 'CYCLES'; C = S.cycles
p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'METAL'; p.get_devices()
for d in p.devices: d.use = True
C.device = 'GPU'; C.samples = SAMPLES; C.use_adaptive_sampling = True; C.adaptive_threshold = .01; C.use_denoising = True; C.denoiser = 'OPENIMAGEDENOISE'
C.max_bounces = 5; C.sample_clamp_indirect = 8; C.caustics_reflective = False; C.caustics_refractive = False
S.view_settings.view_transform = 'Raw'; S.render.film_transparent = True; S.render.use_persistent_data = True
S.render.image_settings.file_format = 'OPEN_EXR'; S.render.image_settings.color_depth = '16'; S.render.image_settings.color_mode = 'RGBA'

W = bpy.data.worlds.new('w'); S.world = W; W.use_nodes = True; nt = W.node_tree; N = nt.nodes; L = nt.links; N.clear()
out = N.new('ShaderNodeOutputWorld'); bg = N.new('ShaderNodeBackground'); L.new(bg.outputs[0], out.inputs[0])
tc = N.new('ShaderNodeTexCoord'); sx = N.new('ShaderNodeSeparateXYZ'); L.new(tc.outputs['Generated'], sx.inputs[0]); lp = N.new('ShaderNodeLightPath')
def M(op, a, b=None, c=None):
    n = N.new('ShaderNodeMath'); n.operation = op
    for i, v in enumerate((a, b, c)):
        if v is None: continue
        if isinstance(v, (int, float)): n.inputs[i].default_value = v
        else: L.new(v, n.inputs[i])
    return n.outputs[0]
notgl = M('SUBTRACT', 1, M('MAXIMUM', lp.outputs['Is Glossy Ray'], lp.outputs['Is Camera Ray']))
up = M('MINIMUM', M('MAXIMUM', M('MULTIPLY', sx.outputs['Z'], 5.), 0.), 1.)
az = M('ARCTAN2', sx.outputs['X'], sx.outputs['Y'])        # 0 = ahead, + = right
def tri(c, w): return M('MAXIMUM', 0., M('SUBTRACT', 1., M('DIVIDE', M('ABSOLUTE', M('SUBTRACT', az, c)), w)))
# lobes sum to one all the way round
lobes = {'front': tri(0, 1.1), 'left': None, 'right': None, 'back': None}
def lobe(name):
    if name == 'front': return tri(0., 1.1)
    if name in ('left', 'right'):
        s = -1 if name == 'left' else 1; a = M('MULTIPLY', az, float(s))
        return M('MAXIMUM', 0., M('MINIMUM', M('DIVIDE', a, 1.1), M('DIVIDE', M('SUBTRACT', 2.2, a), 1.1)))
    return M('MINIMUM', 1., M('MAXIMUM', 0., M('DIVIDE', M('SUBTRACT', M('ABSOLUTE', az), 1.1), 1.1)))
def set_emission(on):
    for m in bpy.data.materials:
        if m.name.startswith('win') and m.name != 'winoff' or m.name == 'lamp':
            b = m.node_tree.nodes['Principled BSDF'].inputs['Emission Strength']; m['s'] = m.get('s', b.default_value); b.default_value = m['s'] if on else 0
for layer in LAYERS:
    t = time.time(); set_emission(layer == 'lamps')
    for l in list(bg.inputs['Strength'].links): L.remove(l)
    if layer == 'lamps': bg.inputs['Strength'].default_value = 0
    elif layer == 'sky': L.new(lp.outputs['Is Glossy Ray'], bg.inputs['Strength'])   # what the water mirrors of the open sky
    else: L.new(M('MULTIPLY', M('MULTIPLY', lobe(layer), up), notgl), bg.inputs['Strength'])
    if layer == 'sky':   # only mirror paths count
        C.max_bounces = 1; C.diffuse_bounces = 0
        for m in bpy.data.materials:
            if m.name == 'water': continue
            b = m.node_tree.nodes['Principled BSDF']
            for inp in ('Specular IOR Level',): b.inputs[inp].default_value = 0
    if layer == 'water':
        bg.inputs['Strength'].default_value = 0; C.max_bounces = 0
        for l in list(bg.inputs['Strength'].links): L.remove(l)
        b = M_W.node_tree.nodes['Principled BSDF']; b.inputs['Emission Color'].default_value = (1, 1, 1, 1); b.inputs['Emission Strength'].default_value = 1
    S.render.filepath = f'{OUT}/{layer}.exr'; bpy.ops.render.render(write_still=True); print('done', layer, round(time.time()-t, 1), flush=True)
