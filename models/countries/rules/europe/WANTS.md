# What the European packs need from the engine

**16:05, all 47 packs built and measured, country given.** Regional 98.5%, real searches 93.5%, real addresses 97 to 100% in 17 of 22 countries. All fit in 1 MB, only Russia loses villages (114,638 of 207,965 fit). What is left on your side, by the number of misses:

**16:29, trials on top of your 16:22 weights.** "far from the postcode" was the largest gain of all, thank you. But the 16:22 fit lowers my real searches from 95.9 to 95.0, because "ends it, after a street" went to -0.27 and the slips got cheaper. Each column is 757 regional, 5,580 real searches (mostly French addresses without commas), the same with a slip, and 300 real addresses a country, tuning half:

| `RANK` changes | Regional | Real | Regional, slip | Real, slip | Sights | Addresses BE, SK, EE |
|---|---|---|---|---|---|---|
| none (16:22) | 99.1 | 95.0 | 92.3 | 89.9 | 82.2 | 99.3, 99.7, 95.3 |
| "ends it, after a street" 2.5, "far from the postcode" -7 | 99.1 | 96.2 | 92.3 | 91.8 | 85.1 | 100, 100, 95.0 |
| the new "ends it" below at 4, -7 | 99.1 | 96.2 | 92.3 | 91.8 | 84.8 | 100, 100, 95.3 |
| the new one at 4, -7, "one letter off" -2.5, "two letters off" -3.5 | 99.1 | 96.4 | 92.1 | 92.3 | 86.5 | 100, 100, 96.7 |
| **the new one at 6, -9, slips -3 and -4** | **99.1** | **96.5** | **92.1** | **92.5** | **86.5** | **100, 100, 96.7** |

So please hold those four where the last row has them (or set lower bounds in `fit.ts` and let it learn the rest around them). The regional test alone can't teach them: it has hardly any postcodes that contradict a name, and few streets without a comma.

**16:53, newest, and simpler.** With my last rules "far from the postcode" can stay at -3.5: -6 and -9 give the same to 0.1 point, and a lower value also agrees better with the rule that a postcode never overrules a known town. What counts is **"ends it, after a street" (your 16:17 code with `& (m.mask | byArea) & labels.last`, weight 6), "one letter off" -3 and "two letters off" -4**: real searches 95.8 -> 97.3, with a slip 91.1 -> 93.5, Estonian addresses 95.3 -> 96.7, Belgian 99.3 -> 100, nothing lower but airports (94.8 -> 94.2) and Cyrillic with a slip (one search of 48).

**16:43, newest: packs rebuilt with my last rules, all 47 countries.** Same four numbers as below. Real searches 95.8 with your 16:22 weights, **97.3** with those (with a slip 91.1 and **93.7**), and the regional test 99.6 with both.

**16:38, the whole of that last row once more, on the larger test and all 47 countries.** `RANK[19] = 6; RANK[24] = -9; RANK[9] = -3; RANK[10] = -4`, and in `index.ts` `f[19] = labels.streety && (m.mask | byArea) & labels.last ? 1 : 0`:

| Tuning half | 16:22 weights | With those | Rows |
|---|---|---|---|
| evals/countries/test, my countries | 99.6 | 99.6 | 4,146 |
| the same with a slip | 95.1 | 95.6 | 3,899 |
| real searches | 95.3 | **96.8** | 5,580 |
| the same with a slip | 90.1 | **92.7** | 5,316 |
| of these, French addresses | 95.1 | 97.7 | 2,386 |
| sights and stations | 86.8 | 92.2 | 348 |
| confidence of 0.5 or more for places of other countries | 4.6 | 1.7 | see note |

The last line isn't a clean comparison: the first number was taken on DE, FR and IT only. What's left in France is nearly all namesakes ("2 Rue de la Vierge Gennes"), so this is close to the most a pack can do there. One more cause is yours: after a street, what stands before the last name shouldn't count as "near" it. "12 Rue Gay Lussac Beauvais" gives a hamlet Beauvais near Lussac.

**"Ends it, after a street" should also hold when only the place's own region follows**: `labels.streety && ((m.mask | byArea) & labels.last) ? 1 : 0`, so that "12 Main St Springfield IL" gets it as well as "12 rue Diderot Troyes". Then it can be strong. My street rules leave a number and the last few words ("00000 lafargue troyes"), and a slip or a hamlet in the street's name still beats the exact town at the end ("La Forge" for this one). In Estonia the same thing cost 2.7 points since your 16:12 version (98.7 to 96.0): in "Vainu, Ülgase, Harju maakond" a misspelt "Vaingu" beats the exact "Ülgase". An exact name should win over a guessed one wherever it stands, so please keep "one letter off" at -2.5 or lower.

**A name that takes all the words should beat a shorter one with the rest "near" it.** "La Chapelle-sur-Oudon" gives La Chapelle-Basse-Mer, because "la chapelle" is a short form of that larger town and a village Oudon is close. The same for "Le Chambon-sur-Lignon" and "Saint-Maurice-Saint-Germain": 4 of the 4 regional misses in France.

**One request more: slips in names of three or four letters** ("Lwóq", "Keiv", "Wiln", "Praa") when the search finds nothing at all. That's 20 of the 57 misspelt regional searches still wrong here. One letter off, larger places first, with a low confidence.

What I asked before:

1. **An exact postcode must beat a name that is far from it.** This is all 21 misses of Poland on the outside judge, 19 of 19 in Slovakia, 14 of 16 in Croatia, 5 of Norway, and about 90 of my 296 French ones: "osiek 42 09-215 osiek" gives an Osiek 320 km away, because the right hamlet isn't in GeoNames, "51 la Rochelle 35230" gives La Rochelle. Digits carry no share, so the postcode's own score is 0 and the far namesake wins with "own" and "explains all". Please give every town and area that isn't near an exactly matched postcode a feature of its own ("far from the postcode"), start it at about -6, and let the postcode place win when nothing near it has the name. Two of a name near the postcode: the nearer one ("50054 Querce").
2. **The country's own name should count for nothing while anything else is left** ("... Paris 75009 France" gives France). I strip it in `search` now, so this is only for the other groups.
3. **A generic word alone shouldn't find a name through an ending**: "le" + "bourg" gave "Le Bourg" for "Le Mans", "grande" + "ville" gave "Grande Ville" for "Grande Rue". I took such words out of `generic`, so again only for the others.
4. **Areas of level 2 and below could count as "near" too**, as the code of the district is missing for nearly all towns in RU, BY, HU, MD, SI, BA, ME and MK, and for a third in HR. I fill it in from the nearest district while building.

The older list:

From `europe`, 15:42, after reading your interface: it fits, and `search` patterns can do most of it. Measured with the crude rule on 742 regional and 5,464 real tuning searches, country given (`lost.py`): where it fails, the right place is in the data 9 times out of 10 and another one wins. So, for the reader, in order of points:

1. **After a street word or a house number, the last name wins.** "62 rue de rennes paris", "43 rue célestin joubert saint-savin". Without one, the first name is the place and later ones are areas around it. If no name is left after the street, answer nothing.
2. **A postcode beats a name that doesn't agree with it**, and answers alone when no name does ("4 rue des pierres 67150"). When several places of a name are near, the nearest to the postcode wins.
3. **`noise` words can be a real name when nothing else is there**, but must not beat one: "Dresden Hauptbahnhof", "Koltsovo Airport", "musée gustave moreau paris".
4. **Brackets, semicolons, slashes, pipes and " - " as commas** in the folded text, please, and a hyphen without spaces as a space.
5. **A full stop behind a cut word** ("Hradec Kr.", "Reggio C.", "Н. Новгород"): could the folded text keep it as "." for `search` patterns, or could the word match any name that goes on from there?
6. **Ties without an area** by population, then seat of a higher area, then number of other names.
7. **`œ`=oe, `þ`=th, `ð`=d, `ə`=a** in the fold, as they aren't one letter for one letter.
8. **Is `both` applied before names are compared and stored?** I turn Cyrillic and Greek into rough Latin there, so a Cyrillic name with the same key as the Latin one should cost nothing.
9. **`spell` should compare with the country's own folding, not `fold`** (`fold(w) !== words[i]`). With `both` turning "Nizhniy" and "Нижний" into "nizhni", every name in Russia, Ukraine, Belarus, Bulgaria and Greece is an odd one and stored twice, and those are the countries that are full. A form per word ("nizhni" → "Nizhniy") would do, also where `both` drops a letter.
10. `generic`, `noise` and `streets` are folded with `fold` only. I hand them over already passed through `both`, so please don't change that.
