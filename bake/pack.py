"""EXR layers -> webp for the page. Usage: pack.py DIR OUTDIR"""
import bpy, sys, os, json
import numpy as np
from PIL import Image
D, O = sys.argv[1:3]; os.makedirs(O, exist_ok=True); rng = np.random.default_rng(1)
def load(n):
    im = bpy.data.images.load(f'{D}/{n}.exr'); im.colorspace_settings.name = 'Non-Color'; a = np.empty(len(im.pixels), np.float32); im.pixels.foreach_get(a)
    return a.reshape(im.size[1], im.size[0], 4)[::-1]
def enc(a): return (np.sqrt(np.clip(a, 0, 1))*255+rng.random(a.shape)).clip(0, 255).astype('uint8')
for n in ['left', 'front', 'right', 'back']: Image.fromarray(enc(load(n)[..., :3])).save(f'{O}/{n}.webp', quality=86, method=6)
Image.fromarray(enc(load('lamps')[..., :3]/4)).save(f'{O}/lamps.webp', quality=86, method=6)
cov = load('front')[..., 3]; sky = load('sky')[..., :3].mean(-1)
h, w = cov.shape; z = np.linspace(.34, -.304, h)[:, None]
water = np.clip(load('water')[..., 0]*2-1, 0, 1)
m = np.concatenate([(cov*255+.5).clip(0, 255), (water*255+.5).clip(0, 255), enc(sky).astype(float)]).astype('uint8')
Image.fromarray(m).save(f'{O}/masks.webp', quality=88, method=6)
print({f: os.path.getsize(f'{O}/{f}')//1000 for f in os.listdir(O)}, 'top row coverage', cov[0].max())
