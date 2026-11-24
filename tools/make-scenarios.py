import json, random
random.seed(7)
def grid(w,h,c): return [[c]*w for _ in range(h)]
def out(g): return ["".join(r) for r in g]

# ---------- Scenario 1: forest road ambush ----------
W,H=32,22; g=grid(W,H,'.')
# road: gentle curve west->east
for x in range(W):
    yc = 11 + (1 if 10<=x<=18 else 0) - (1 if x>=24 else 0)
    for y in (yc-1,yc,yc+1): g[y][x]=','
# stream north->south at x=21..22 with a wooden bridge on the road
for y in range(H):
    for x in (21,22):
        if g[y][x]==',': g[y][x]='='
        else: g[y][x]='~'
    if y in (0,1,2,19,20,21): g[y][23]='~'
# northern wooded ridge and southern thicket
for (cx,cy,r,n) in [(9,4,4,14),(16,5,4,12),(27,4,4,10),(6,17,3,8),(14,17,4,12),(28,17,3,9)]:
    for _ in range(n):
        x=cx+random.randint(-r,r); y=cy+random.randint(-r//2-1,r//2+1)
        if 0<=x<W and 0<=y<H and g[y][x]=='.': g[y][x]='T'
for (cx,cy,r,n) in [(13,7,3,10),(17,8,2,6),(11,15,3,10),(16,14,3,9),(4,7,2,5),(27,8,2,5)]:
    for _ in range(n):
        x=cx+random.randint(-r,r); y=cy+random.randint(-1,1)
        if 0<=x<W and 0<=y<H and g[y][x]=='.': g[y][x]='x'
for (x,y) in [(12,9),(18,13),(25,14),(7,13),(26,8)]:
    if g[y][x] in '.x': g[y][x]='p'
# make sure spawn squares are free
spawn=[[2,10],[2,11],[3,10],[3,11],[2,12],[3,12]]
for x,y in spawn: g[y][x]=','
enemies=[
 {"monster":"Goblin","source":"MM","x":15,"y":6,"name":"Goblin Archer"},
 {"monster":"Goblin","source":"MM","x":19,"y":5,"name":"Goblin Archer"},
 {"monster":"Goblin","source":"MM","x":12,"y":15,"name":"Goblin Skulker"},
 {"monster":"Goblin","source":"MM","x":16,"y":16,"name":"Goblin Skulker"},
 {"monster":"Goblin Boss","source":"MM","x":25,"y":11},
 {"monster":"Wolf","source":"MM","x":26,"y":9},
 {"monster":"Wolf","source":"MM","x":26,"y":13},
]
for e in enemies: g[e["y"]][e["x"]] = '.' if g[e["y"]][e["x"]] in 'Tp~' else g[e["y"]][e["x"]]
s1={"id":"ambush","name":"Ambush at Hollow Bend","theme":"forest","light":"bright","level":3,
 "description":"The Triboar Trail bends through a wooded hollow before a narrow bridge. Goblin archers hide among the trees on the ridge, skulkers lurk in the thicket, and their boss waits at the bridge with two wolves. Four level 3 heroes.",
 "map":{"w":W,"h":H,"tiles":out(g)},"partySpawns":spawn,"enemies":enemies,
 "pregens":["pregens/brannoc-3.json","pregens/pip-3.json","pregens/ilsa-3.json","pregens/aelar-3.json"]}

# ---------- Scenario 2: flooded crypt ----------
W,H=36,24; g=grid(W,H,'#')
def room(x0,y0,x1,y1,c='.'):
    for y in range(y0,y1+1):
        for x in range(x0,x1+1): g[y][x]=c
room(1,9,7,15)            # entrance stair hall
room(8,11,12,13)          # corridor
room(13,4,25,19)          # great flooded hall
room(26,10,29,13)         # passage east
room(30,6,34,17)          # altar chamber
room(15,1,23,3)           # north tomb
room(15,20,23,22)         # south tomb
for x in (18,19,20): g[3][x]='D' if x==19 else g[3][x]; g[20][x]='D' if x==19 else g[20][x]
g[4][19]='.'; g[19][19]='.'
# water in the middle of the hall, pillars in two rows
for y in range(8,16):
    for x in range(16,23): g[y][x]='~'
for x in (15,18,21,24):
    for y in (6,17): g[y][x]='p'
for y in (9,14): g[y][14]='p'; g[y][24]='p'
# rubble and sarcophagi (low cover)
for (x,y) in [(9,12),(27,11),(13,12),(25,8)]: g[y][x]='r'
for (x,y) in [(16,2),(18,2),(20,2),(22,2),(16,21),(18,21),(20,21),(22,21)]: g[y][x]='c'
for (x,y) in [(32,8),(32,15)]: g[y][x]='p'
g[11][33]='c'; g[12][33]='c'   # altar
for (x,y) in [(3,10),(5,14)]: g[y][x]='s'
spawn=[[2,11],[2,12],[2,13],[3,11],[3,12],[3,13]]
for x,y in spawn: g[y][x]='.'
enemies=[
 {"monster":"Skeleton","source":"MM","x":14,"y":7},
 {"monster":"Skeleton","source":"MM","x":14,"y":16},
 {"monster":"Skeleton","source":"MM","x":17,"y":2,"name":"Skeleton Archer"},
 {"monster":"Skeleton","source":"MM","x":21,"y":21,"name":"Skeleton Archer"},
 {"monster":"Zombie","source":"MM","x":19,"y":10},
 {"monster":"Zombie","source":"MM","x":20,"y":13},
 {"monster":"Ghoul","source":"MM","x":24,"y":5},
 {"monster":"Ghoul","source":"MM","x":24,"y":18},
 {"monster":"Wight","source":"MM","x":31,"y":9,"name":"Crypt Warden"},
 {"monster":"Cult Fanatic","source":"MM","x":31,"y":12,"name":"Bone Priest"},
]
s2={"id":"crypt","name":"The Drowned Crypt","theme":"crypt","light":"dark","level":5,
 "description":"Beneath a ruined chapel, a flooded hall of pillars leads to the altar of the Bone Priest. Skeletons guard the tombs, zombies wade through the black water and two ghouls hunt in the dark, while a wight guards its master. Four level 5 heroes.",
 "map":{"w":W,"h":H,"tiles":out(g)},"partySpawns":spawn,"enemies":enemies,
 "pregens":["pregens/brannoc-5.json","pregens/pip-5.json","pregens/ilsa-5.json","pregens/aelar-5.json"]}
for s in (s1,s2):
    json.dump(s,open(f"scenarios/{s['id']}.json","w"),indent=1)
    print(s["name"]); print("\n".join(s["map"]["tiles"]))
