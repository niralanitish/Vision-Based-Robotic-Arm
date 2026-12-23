"""Procedural visual/kinematic reference, not fabrication CAD. Requires numpy, trimesh, shapely."""
from pathlib import Path
import json, math
import numpy as np
import trimesh as tm
from shapely.geometry import Polygon
from shapely.ops import triangulate
from trimesh.visual.material import PBRMaterial

OUT=Path(__file__).resolve().parent
S=tm.Scene(base_frame='World')
M={}
for name,color,metal,rough in [
 ('yellow_plastic',[247,190,25,255],0,.53),('yellow_dark',[205,142,9,255],0,.58),
 ('servo_blue',[25,75,152,255],.10,.37),('servo_blue_light',[44,115,192,255],.05,.42),
 ('label_black',[28,32,37,255],0,.7),('label_gold',[214,174,76,255],.15,.5),
 ('steel',[158,166,174,255],.75,.35),('black',[29,34,40,255],0,.68)]:
 M[name]=PBRMaterial(name=name,baseColorFactor=color,metallicFactor=metal,roughnessFactor=rough)

def T(p=(0,0,0),axis=None,deg=0):
 m=np.eye(4)
 if axis is not None: m=tm.transformations.rotation_matrix(math.radians(deg),axis)
 m[:3,3]=np.array(p)*.001
 return m

def group(name,parent,p=(0,0,0),axis=None,deg=0):
 S.graph.update(frame_to=name,frame_from=parent,matrix=T(p,axis,deg))
 return name

def mesh(name,parent,g,material,p=(0,0,0),axis=None,deg=0):
 g.apply_scale(.001)
 g.visual=tm.visual.TextureVisuals(material=M[material])
 S.add_geometry(g,node_name=name,geom_name=name,parent_node_name=parent,transform=T(p,axis,deg))

def box(n,p,size,pos,mat='yellow_plastic',axis=None,deg=0):
 mesh(n,p,tm.creation.box(extents=size),mat,pos,axis,deg)

def cyl(n,p,r,h,pos,mat='yellow_plastic',axis='y',sections=48):
 g=tm.creation.cylinder(radius=r,height=h,sections=sections)
 if axis=='y': g.apply_transform(tm.transformations.rotation_matrix(-math.pi/2,[1,0,0]))
 elif axis=='x': g.apply_transform(tm.transformations.rotation_matrix(math.pi/2,[0,1,0]))
 mesh(n,p,g,mat,pos)

def poly(n,p,pts,depth,mat='yellow_plastic',pos=(0,0,0)):
 shape=Polygon(pts)
 assert shape.is_valid
 verts=[]; faces=[]; lookup={}
 for tri in triangulate(shape):
  if not shape.covers(tri): continue
  face=[]
  for xy in list(tri.exterior.coords)[:3]:
   if xy not in lookup: lookup[xy]=len(verts); verts.append(xy)
   face.append(lookup[xy])
  faces.append(face)
 g=tm.creation.extrude_triangulation(np.array(verts),np.array(faces),height=depth)
 g.apply_translation((0,0,-depth/2)); g.fix_normals()
 mesh(n,p,g,mat,pos)

def screw(n,p,pos,axis='x',r=2.1):
 cyl(n,p,r,1.3,pos,'steel',axis,24)
 # dark cross slot on outer face; simplified circular recess
 offset={'x':(0.7 if pos[0]>=0 else -0.7,0,0),'y':(0,.7,0),'z':(0,0,.7 if pos[2]>=0 else -.7)}[axis]
 q=tuple(np.array(pos)+offset)
 cyl(n+'_recess',p,r*.37,.15,q,'black',axis,12)

def servo(n,parent,at,orient=None):
 g=group(n,parent,at,*(orient or (None,0)))
 box(n+'_case',g,(23,12,24),(0,0,0),'servo_blue')
 box(n+'_lid',g,(23.6,2,24.6),(0,6.3,0),'servo_blue_light')
 box(n+'_bottom',g,(23.6,1.4,24.6),(0,-6.1,0),'servo_blue_light')
 for x in [-14,14]:
  box(n+f'_lug_{x}',g,(6,2,10),(x,-4,0),'servo_blue')
  screw(n+f'_lug_screw_{x}',g,(x,-2.3,0),'y',1.45)
 box(n+'_label',g,(15,.25,17),(0,7.4,0),'label_black')
 for i,w in enumerate([10,7,11]): box(n+f'_label_line_{i}',g,(w,.12,.65),(0,7.57,-4+i*3),'label_gold')
 cyl(n+'_output_boss',g,5,2,(9,0,0),'servo_blue_light','x')
 cyl(n+'_spline',g,2.2,4,(13,0,0),'steel','x',24)
 return g

def frame(n,p,length,width=34):
 # paired side rails around open rectangular center, joint bosses near both ends
 for side in [-1,1]:
  x=side*(width/2-3)
  box(n+f'_rail_{side}',p,(6,length-6,8),(x,length/2,0))
  for y in [0,length]:
   cyl(n+f'_pivot_{side}_{y}',p,5.7,6,(x,y,0),'yellow_plastic','x')
   screw(n+f'_bolt_{side}_{y}',p,(side*(width/2+.75),y,0),'x')
 for y in [7,length-7]: box(n+f'_crossbar_{y}',p,(width,6,8),(0,y,0))

root=group('RobotRoot','World')
fixed=group('FixedBase',root)
# Four pedestal legs and feet, all within approx 85 mm diameter.
for i in range(4):
 a=i*90+45
 leg=group(f'PedestalLeg_{i}',fixed,(0,0,0),(0,1,0),a)
 box(f'Leg_{i}_upright',leg,(10,25,7),(0,13,33))
 box(f'Leg_{i}_foot',leg,(14,3,13),(0,1.5,34))
 box(f'Leg_{i}_brace',leg,(10,5,23),(0,23,24))
 screw(f'FootScrew_{i}',leg,(0,3.7,37),'y',1.7)
cyl('Fixed_base_plate',fixed,39,3,(0,26.5,0))
servo('Servo1_Base',fixed,(0,17,0),((0,0,1),90))
base=group('Joint_Base_Yaw',root,(0,29,0),(0,1,0),0)
cyl('Rotating_turntable',base,42.5,4,(0,2,0))
cyl('Turntable_rim',base,41.3,1.2,(0,4.4,0),'yellow_dark')
# shoulder motor fixed to turntable, output axis along X
servo('Servo2_Shoulder',base,(0,12,0))
for side in [-1,1]:
 box(f'Shoulder_bracket_{side}',base,(4,13,11),(side*16,10,0))
 screw(f'Shoulder_mount_{side}',base,(side*18.7,12,0),'x')
shoulder=group('Joint_Shoulder_Pitch',base,(0,12,0),(1,0,0),22)
frame('LowerLink',shoulder,51,34)
servo('Servo3_Elbow',shoulder,(0,51,0),((1,0,0),-16))
elbow=group('Joint_Elbow_Pitch',shoulder,(0,51,0),(1,0,0),-32)
frame('UpperLink',elbow,60,34)
servo('Servo4_Wrist',elbow,(0,47,0),((0,0,1),90))
# Wrist is provisionally a roll about longitudinal link axis.
wrist=group('Joint_Wrist_Roll',elbow,(0,60,0),(0,1,0),0)
cyl('Wrist_lower_plate',wrist,27,3,(0,2,0))
cyl('Wrist_upper_plate',wrist,23,3,(0,5,0))
for i in range(6):
 a=i*60
 g=group(f'WristRib_{i}',wrist,(0,0,0),(0,1,0),a)
 box(f'Wrist_tab_{i}',g,(5,3,12),(0,5,24))
for side in [-1,1]:
 box(f'Gripper_mount_{side}',wrist,(4,12,8),(side*15,11,-8))
servo('Servo5_Gripper',wrist,(8,13,-14),((0,1,0),-90))
box('Gripper_gear_carrier',wrist,(34,4,11),(0,8,0))
# two jaw pivots at the same height and gear centers 16 mm apart
left=group('Joint_Gripper_Left',wrist,(-8,13,0),(0,0,1),12)
right=group('Joint_Gripper_Right',wrist,(8,13,0),(0,0,1),-12)
outline=[(-5,-4),(-10,1),(-20,19),(-20,28),(-13,50),(-8,51),(-4,45),(-2,29),(-9,25),(-4,14),(4,8),(7,1),(3,-5)]
for side,j in [(-1,left),(1,right)]:
 pts=outline if side==-1 else [(-x,y) for x,y in outline][::-1]
 poly(f'Jaw_{side}_body',j,pts,5,'yellow_plastic',(0,0,3))
 # serrations along the inner gripping face, near the top
 for i in range(8):
  y=29+i*2; x=-2-(y-29)*.12
  if side==1: x=-x
  poly(f'Jaw_{side}_tooth_{i}',j,[(x,y),(x-side*1.5,y+.7),(x,y+1.4)],5,'yellow_dark',(0,0,3))
 # gear teeth alternate root and tip radial outline
 gp=[]
 for k in range(12):
  for offset,r in [(0,7),(.20,9),(.70,9),(.90,7)]:
   a=(k+offset)*2*math.pi/12; gp.append((r*math.cos(a),r*math.sin(a)))
 poly(f'GripperGear_{side}',j,gp,4,'yellow_plastic',(0,0,0))
 cyl(f'GearHub_{side}',j,3.5,1.6,(0,0,3),'yellow_dark','z')
 screw(f'JawPivot_{side}',j,(0,0,6),'z',2.3)
# TCP reference in wrist local coordinates; not a physical geometry.
group('TCP_Grasp_Reference',wrist,(0,49,3))

if __name__=='__main__':
 data=S.export(file_type='glb'); (OUT/'yellow_robotic_arm.glb').write_bytes(data)
 print('GLB bytes:',len(data),'bounds (m):',S.bounds,'geometries:',len(S.geometry))
