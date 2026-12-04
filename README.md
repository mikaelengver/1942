# THUNDERWING – Lasereskadern

Ett vertikalt scrollande flygskjutspel i webbläsaren, inspirerat av de klassiska
arkadspelen, men med moderna superklassiga vapen. Allt (grafik, musik, ljud,
banor) är originalskapat med kod: ren HTML5 Canvas + Web Audio, inga beroenden
och inget byggsteg.

## Spela

Öppna `index.html` i en webbläsare. Klart!

(Vill du hellre köra via en lokal server: `python3 -m http.server` och gå till
<http://localhost:8000>.)

### Kontroller

| Tangentbord | Pekskärm | Funktion |
|---|---|---|
| Pilar / WASD | Dra med fingret | Flyg |
| – | – | Skjuter automatiskt |
| X / B | EMP-knappen | EMP-bomb: rensar alla fiendeskott och skadar allt på skärmen |
| Shift / C | RULL-knappen | Rulla: kort odödlighet (3 laddningar, laddas om) |
| P / Esc | – | Paus |
| M | – | Ljud av/på |

## Vapen

Fiender släpper vapenkapslar. Kapselns bokstav byter vapen var
annan sekund, så du kan vänta in det du vill ha. Plocka **samma** vapen igen
för att uppgradera det (nivå 1–4). Byter du vapen behåller du nivån.

| | Vapen | Beskrivning |
|---|---|---|
| **V** | VULCAN | Snabbskjutande kulspruta, fler pipor per nivå |
| **L** | LASER | Kontinuerlig stråle som går igenom allt, sidolasrar från nivå 3 |
| **S** | SPREAD | Solfjäder av skott, 3 → 9 skott |
| **H** | HOMING | Målsökande robotar, 2 → 6 per salva |
| **P** | PLASMA | Långsamma klot som exploderar med areaskada |
| **T** | TESLA | Kedjeblixt som hoppar mellan fiender, fler hopp per nivå |

Andra upplockningar: **B** (extra EMP-bomb), **S** (sköld som tar en träff)
och **1UP** (extra liv). Du får också ett extra liv var 60 000:e poäng.

## Fiender och banor

- Jaktplan i formationer (raka linjer, V, svepande bågar, sinusvågor, loopar)
- Röda skvadroner: skjut ner alla fem för bonus + vapenkapsel
- Störtdykare som siktar på dig
- Bombplan och kanonbåtar
- Tungt kanonplan som mellanboss
- **Dreadnought**: en flygande fästning med fyra kanontorn och en energikärna
  i tre faser. Kärnan är skärmad så länge tornen står kvar.

Banorna roterar mellan Azurbukten, Glödkusten och Midnattsarkipelagen, och
svårighetsgraden ökar för varje bana. Rekordet sparas i webbläsaren.

## Filer

- `index.html` – sidan
- `game.js` – hela spelet
