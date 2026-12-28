// Half-finished builds to start from. Each is an ordinary list of steps, so every step can be changed.
export const STARTERS = [
 {
  "k": "box",
  "name": "Box with a lid",
  "card": "#ffd9a0",
  "text": "Draw on the sides to make it yours",
  "tip": "Tap a side of the box, then draw on it",
  "doc": {
   "name": "My box",
   "color": "#2a9df4",
   "feats": [
    {
     "id": "b1",
     "t": "draw",
     "on": "bed",
     "how": "pull",
     "h": 32,
     "picks": null,
     "paths": [
      {
       "c": true,
       "s": [ -35, -17 ],
       "g": [
        {
         "t": "A",
         "m": [ -32.6569, -22.6569 ],
         "p": [ -27, -25 ]
        },
        {
         "t": "L",
         "p": [ 27, -25 ]
        },
        {
         "t": "A",
         "m": [ 32.6569, -22.6569 ],
         "p": [ 35, -17 ]
        },
        {
         "t": "L",
         "p": [ 35, 17 ]
        },
        {
         "t": "A",
         "m": [ 32.6569, 22.6569 ],
         "p": [ 27, 25 ]
        },
        {
         "t": "L",
         "p": [ -27, 25 ]
        },
        {
         "t": "A",
         "m": [ -32.6569, 22.6569 ],
         "p": [ -35, 17 ]
        },
        {
         "t": "L",
         "p": [ -35, -17 ]
        } ],
       "id": "p1",
       "gen": {
        "k": "round",
        "x": 0,
        "y": 0,
        "r": 0,
        "w": 70,
        "h": 50,
        "cr": 8
       }
      } ]
    },
    {
     "id": "b2",
     "t": "hollow",
     "f": {
      "p": [ 34, 0, 32 ],
      "n": [ 0, 0, 1 ],
      "k": "b1.9"
     },
     "w": 2.4
    },
    {
     "id": "b3",
     "t": "lid",
     "f": {
      "p": [ 34, 0, 32 ],
      "n": [ 0, 0, 1 ],
      "k": "b1.9"
     },
     "h": 3,
     "lip": 5,
     "gap": 0.3
    } ]
  }
 },
 {
  "k": "cup",
  "name": "Pencil cup",
  "card": "#7fd8ff",
  "text": "Change the twist or the number of sides",
  "tip": "Tap the first step below to change the twist",
  "doc": {
   "name": "My pencil cup",
   "color": "#ffc400",
   "feats": [
    {
     "id": "c1",
     "t": "draw",
     "on": "bed",
     "how": "twist",
     "turn": 40,
     "h": 95,
     "picks": null,
     "paths": [
      {
       "c": true,
       "s": [ -19, 32.909 ],
       "g": [
        {
         "t": "L",
         "p": [ -38, 0 ]
        },
        {
         "t": "L",
         "p": [ -19, -32.909 ]
        },
        {
         "t": "L",
         "p": [ 19, -32.909 ]
        },
        {
         "t": "L",
         "p": [ 38, 0 ]
        },
        {
         "t": "L",
         "p": [ 19, 32.909 ]
        },
        {
         "t": "L",
         "p": [ -19, 32.909 ]
        } ],
       "id": "p1",
       "gen": {
        "k": "sides",
        "x": 0,
        "y": 0,
        "r": 0,
        "w": 76,
        "n": 6
       }
      } ]
    },
    {
     "id": "c2",
     "t": "hollow",
     "f": {
      "p": [ 0, 0, 95 ],
      "n": [ 0, 0, 1 ],
      "k": "c1.7"
     },
     "w": 2.6
    } ]
  }
 },
 {
  "k": "stand",
  "name": "Phone stand",
  "card": "#a5e0c8",
  "text": "Cut a slot for the cable or add a name",
  "tip": "Tap the sloping back, then draw on it",
  "doc": {
   "name": "My phone stand",
   "color": "#8a4fd6",
   "feats": [
    {
     "id": "s1",
     "t": "draw",
     "on": {
      "board": {
       "o": [ -35, 0, 0 ],
       "x": [ 0, 1, 0 ],
       "y": [ 0, 0, 1 ],
       "n": [ 1, 0, 0 ]
      }
     },
     "how": "pull",
     "h": 70,
     "picks": null,
     "paths": [
      {
       "id": "p1",
       "c": true,
       "s": [ -34, 0 ],
       "g": [
        {
         "t": "L",
         "p": [ 40, 0 ]
        },
        {
         "t": "L",
         "p": [ 40, 5 ]
        },
        {
         "t": "L",
         "p": [ 4, 5 ]
        },
        {
         "t": "L",
         "p": [ 20.5, 80 ]
        },
        {
         "t": "L",
         "p": [ 14.5, 80 ]
        },
        {
         "t": "L",
         "p": [ -14, 5 ]
        },
        {
         "t": "L",
         "p": [ -26, 5 ]
        },
        {
         "t": "L",
         "p": [ -26, 16 ]
        },
        {
         "t": "L",
         "p": [ -34, 16 ]
        },
        {
         "t": "L",
         "p": [ -34, 0 ]
        } ]
      } ]
    },
    {
     "id": "s2",
     "t": "round",
     "e": [
      {
       "p": [ 0, -34, 16 ],
       "k": [
        "s1.0",
        "s1.1" ]
      },
      {
       "p": [ 0, -26, 16 ],
       "k": [
        "s1.1",
        "s1.2" ]
      },
      {
       "p": [ 0, 14.5, 80 ],
       "k": [
        "s1.4",
        "s1.5" ]
      },
      {
       "p": [ 0, 20.5, 80 ],
       "k": [
        "s1.5",
        "s1.6" ]
      } ],
     "r": 1.5
    } ]
  }
 },
 {
  "k": "hook",
  "name": "Wall hook",
  "card": "#ff8fa5",
  "text": "Give it ears, a tail or a new shape",
  "tip": "Tap the front, then draw on it",
  "doc": {
   "name": "My hook",
   "color": "#19a974",
   "feats": [
    {
     "id": "h1",
     "t": "draw",
     "on": "bed",
     "how": "pull",
     "h": 5,
     "picks": null,
     "paths": [
      {
       "c": true,
       "s": [ -17, -28 ],
       "g": [
        {
         "t": "A",
         "m": [ -14.0711, -35.0711 ],
         "p": [ -7, -38 ]
        },
        {
         "t": "L",
         "p": [ 7, -38 ]
        },
        {
         "t": "A",
         "m": [ 14.0711, -35.0711 ],
         "p": [ 17, -28 ]
        },
        {
         "t": "L",
         "p": [ 17, 28 ]
        },
        {
         "t": "A",
         "m": [ 14.0711, 35.0711 ],
         "p": [ 7, 38 ]
        },
        {
         "t": "L",
         "p": [ -7, 38 ]
        },
        {
         "t": "A",
         "m": [ -14.0711, 35.0711 ],
         "p": [ -17, 28 ]
        },
        {
         "t": "L",
         "p": [ -17, -28 ]
        } ],
       "id": "p1",
       "gen": {
        "k": "round",
        "x": 0,
        "y": 0,
        "r": 0,
        "w": 34,
        "h": 76,
        "cr": 10
       }
      } ]
    },
    {
     "id": "h2",
     "t": "draw",
     "on": {
      "p": [ 0, -14, 5 ],
      "n": [ 0, 0, 1 ],
      "k": "h1.9"
     },
     "how": "pull",
     "h": 28,
     "picks": null,
     "paths": [
      {
       "c": true,
       "s": [ -5, -19 ],
       "g": [
        {
         "t": "L",
         "p": [ 5, -19 ]
        },
        {
         "t": "A",
         "m": [ 10, -14 ],
         "p": [ 5, -9 ]
        },
        {
         "t": "L",
         "p": [ -5, -9 ]
        },
        {
         "t": "A",
         "m": [ -10, -14 ],
         "p": [ -5, -19 ]
        } ],
       "id": "p2",
       "gen": {
        "k": "slot",
        "x": 0,
        "y": -14,
        "r": 0,
        "w": 20,
        "h": 10
       }
      } ]
    },
    {
     "id": "h3",
     "t": "draw",
     "on": {
      "p": [ 0, -14, 33 ],
      "n": [ 0, 0, 1 ],
      "k": "h2.5"
     },
     "how": "pull",
     "h": 6,
     "picks": null,
     "paths": [
      {
       "c": true,
       "s": [ -10, -14.1 ],
       "g": [
        {
         "t": "A",
         "m": [ -8.5648, -17.5648 ],
         "p": [ -5.1, -19 ]
        },
        {
         "t": "L",
         "p": [ 5.1, -19 ]
        },
        {
         "t": "A",
         "m": [ 8.5648, -17.5648 ],
         "p": [ 10, -14.1 ]
        },
        {
         "t": "L",
         "p": [ 10, -3.9 ]
        },
        {
         "t": "A",
         "m": [ 8.5648, -0.4352 ],
         "p": [ 5.1, 1 ]
        },
        {
         "t": "L",
         "p": [ -5.1, 1 ]
        },
        {
         "t": "A",
         "m": [ -8.5648, -0.4352 ],
         "p": [ -10, -3.9 ]
        },
        {
         "t": "L",
         "p": [ -10, -14.1 ]
        } ],
       "id": "p3",
       "gen": {
        "k": "round",
        "x": 0,
        "y": -9,
        "r": 0,
        "w": 20,
        "h": 20,
        "cr": 4.9
       }
      } ]
    },
    {
     "id": "h4",
     "t": "solid",
     "k": "screw",
     "on": {
      "p": [ 0, 28, 5 ],
      "n": [ 0, 0, 1 ],
      "k": "h1.9"
     },
     "u": 0,
     "v": 28,
     "r": 0,
     "d": {
      "w": 4.5,
      "h": 10
     },
     "thru": true
    },
    {
     "id": "h5",
     "t": "solid",
     "k": "screw",
     "on": {
      "p": [ 0, 6, 5 ],
      "n": [ 0, 0, 1 ],
      "k": "h1.9"
     },
     "u": 0,
     "v": 6,
     "r": 0,
     "d": {
      "w": 4.5,
      "h": 10
     },
     "thru": true
    },
    {
     "id": "h6",
     "t": "round",
     "e": [
      {
       "p": [ -17, 0, 5 ],
       "k": [
        "h1.0",
        "h1.9" ]
      },
      {
       "p": [ 0, 38, 5 ],
       "k": [
        "h1.9",
        "h1.2" ]
      },
      {
       "p": [ 0, -38, 5 ],
       "k": [
        "h1.9",
        "h1.6" ]
      },
      {
       "p": [ 17, 0, 5 ],
       "k": [
        "h1.9",
        "h1.4" ]
      } ],
     "r": 2
    } ]
  }
 }
];
