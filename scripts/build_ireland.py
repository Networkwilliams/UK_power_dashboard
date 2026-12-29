#!/usr/bin/env python3
"""Build data/ireland.json: SEMO unit ids -> name, fuel and place.

Unit ids, names and connection points: SEMO's published loss-factor lists for
Ireland (2024-25) and Northern Ireland (2026-27). Places: the Global Power Plant
Database (WRI, CC BY 4.0) where it has the site, otherwise set by hand to the
connecting substation, so treat them as good to a few kilometres.
"""
import json
import pathlib
import re

# connection point -> lat, lon
AT = {k.strip(): tuple(map(float, v.split(","))) for k, v in (l.rsplit(":", 1) for l in """
THURLES:52.68,-7.80
AGHADA:51.835,-8.236
ATHEA:52.47,-9.32
SHANKILL:54.05,-7.35
KILTEEL:53.23,-6.53
ARKLOW:52.80,-6.30
ARKLOW BANK:52.79,-5.95
CATH_FALL:54.50,-8.18
CRANE:52.55,-6.30
BALLYLICKEY:51.72,-9.44
TRALEE:52.29,-9.60
RATRUSSAN:54.00,-7.115
BARRYMORE:52.179,-8.091
BOGGERAGH:52.04,-8.915
SLIEVECALLAN:52.84,-9.27
TRILLICK:55.17,-7.45
MACROOM:51.90,-8.96
CHARLEVILLE:52.30,-8.60
BOOLTIAGH:52.78,-9.12
LISHEEN:52.759,-7.717
WATERFORD:52.30,-7.15
LODGEWOOD:52.59,-6.639
LETTERKENNY:54.93,-7.78
COOMAGEARLAH:51.934,-9.327
CLAHANE:52.25,-9.62
CLOGHBOOLA:52.345,-9.451
WEXFORD:52.22,-6.42
CAUTEEN:52.64,-8.11
BINBANE:54.72,-8.30
GARROW:52.017,-9.155
DUBLIN BAY:53.34,-6.200
HUNTSTOWN:53.412,-6.326
CORDAL:52.21,-9.32
STONESTOWN:53.18,-7.90
DROMADA:52.47,-9.24
GARVAGH:54.16,-8.222
GLENLARA:52.256,-9.134
DERRYBRIEN:53.094,-8.610
CUSHALING:53.29,-7.085
CORDUFF:53.41,-6.37
MEATH HILL:53.89,-6.85
COOMATAGGART:51.87,-9.25
CARLOW:52.80,-6.95
GORMAN:53.69,-6.60
GREAT ISLAND:52.279,-6.994
GLENREE:54.11,-9.10
GOLAGH:54.64,-7.98
FINGLAS:53.41,-6.29
DUNDALK:54.00,-6.42
RATHKEALE:52.50,-8.95
BALTRASNA:53.50,-6.60
KINNEGAD:53.45,-7.05
GALLANSTOWN:53.55,-6.50
INCHICORE:53.34,-6.32
DRYBRIDGE:53.70,-6.40
KNOCKACUMMER:52.279,-9.099
TAWNAGHMORE:54.193,-9.221
CUNGHILL:54.20,-8.72
KILL HILL:52.539,-7.774
GALWAY:53.30,-9.00
REAMORE:52.341,-9.568
KNOCKALOUGH:53.35,-9.30
DUNMANWAY:51.75,-9.10
TRIEN:52.43,-9.28
KILPADDOGE:52.58,-9.47
LISLEA:54.10,-6.97
INISCARRA:51.883,-8.633
CARRIGADROHI:51.90,-8.87
LISDRUM:54.25,-6.95
SALTHILL:53.30,-9.30
POLLAPHUCA:53.13,-6.60
LENALEA:54.90,-7.88
KNOCKRAHA:51.96,-8.34
LANESBORO:53.67,-7.98
DERRYCARNEY:53.25,-7.87
MULREAVY:54.72,-8.00
MEENTYCAT:54.87,-7.856
IKERRIN:52.935,-7.705
DALTON:53.80,-8.95
TULLABRACK:52.68,-9.47
MOUNT LUCAS:53.281,-7.221
MONEYPOINT:52.607,-9.424
CASTLEBAR:53.90,-9.358
BLUNDELSTOWN:53.60,-6.63
GARBALLAGH:53.70,-6.45
NORTH WALL:53.35,-6.21
CLOGHER:54.73,-7.85
BANOGE:52.67,-6.30
KILCUMBER:53.32,-7.15
BELLACORICK:54.113,-9.588
ROSSPILE:52.29,-6.80
DERRYIRON:53.359,-7.213
SLIABH BAWN:53.736,-8.068
SHANNONBRIDGE:53.273,-8.040
AUGHINISH:52.632,-9.060
UGGOOL:53.36,-9.37
TARBERT:52.589,-9.363
TIMAHOE:53.33,-6.82
TURLOUGH HILL:53.024,-6.416
TULLABEG:52.60,-6.35
CORDERRY:54.122,-8.146
TYNAGH:53.166,-8.381
WHITEGATE:51.816,-8.251
WOODHOUSE:52.10,-7.80
CARRIGDANGAN:51.85,-9.10
TIEVEBRACK:54.85,-8.20
ARDNACRUSHA:52.706,-8.613
ERNE:54.495,-8.150
""".strip().splitlines())}

# fuel | connection point | station name | unit numbers (GU_ is added)
IRELAND = """
hydro|ARDNACRUSHA|Ardnacrusha|400200 400201 400202 400203
hydro|ERNE|Erne|400210 400211 400220 400221
hydro|INISCARRA|Inniscarra|400280 400281
hydro|CARRIGADROHI|Carrigadrohid|400290
hydro|POLLAPHUCA|Liffey|400250 400251 401220 400252 400260
hydro|BINBANE|Clady|401190
hydro|CHARLEVILLE|Bruree|400670
storage|TURLOUGH HILL|Turlough Hill|400360 400361 400362 400363
gas|AGHADA|Aghada|400180 400850 400181 400182 400183
gas|WHITEGATE|Whitegate|400930
gas|DUBLIN BAY|Dublin Bay|400500
gas|DUBLIN BAY|Poolbeg|403620 400324 400325 403610
gas|HUNTSTOWN|Huntstown|400540 400480 405860
gas|CORDUFF|Corduff|403680
gas|GREAT ISLAND|Great Island|400762
gas|NORTH WALL|North Wall|405850
gas|TYNAGH|Tynagh|400530
gas|AUGHINISH|Sealrock|400120 400121
gas|SHANNONBRIDGE|Shannonbridge|406510
other|MONEYPOINT|Moneypoint|400270 400271 400272
other|TARBERT|Tarbert|400750 400751 400752 400753
other|TAWNAGHMORE|Tawnaghmore|400780 400781
other|DERRYIRON|Rhode|400770 400771
other|CUSHALING|Cushaling peaking|401010 401011
biomass|CUSHALING|Edenderry|401860
biomass|DUBLIN BAY|Dublin Waste to Energy|402030
biomass|DRYBRIDGE|Meath waste to energy|401230
storage|AGHADA|Aghada batteries|403560 403570 404920
storage|CRANE|Avonbeg battery|404530
storage|GORMAN|Gorman battery|404260
storage|GOLAGH|Golagh battery|404270
storage|FINGLAS|Gardnershill battery|404510
storage|INCHICORE|Kylemore battery|403630
storage|DUBLIN BAY|Poolbeg batteries|403600 403660
storage|TAWNAGHMORE|Killala battery|404550
storage|KILPADDOGE|Kelwin battery|404520
storage|LISDRUM|Lisdrumdoagh battery|404900
storage|DERRYCARNEY|Lumcloon batteries|404360 404370
storage|BANOGE|Gorey battery|404540
storage|KILCUMBER|Cloncreen battery|407320
storage|KILTEEL|Porterstown battery|405070
storage|SHANNONBRIDGE|Shannonbridge batteries|404380 404390
storage|ATHEA|Beenanaspuck battery|404010
solar|BALTRASNA|Hilltown|405090
solar|KINNEGAD|Hortland|405100
solar|GALLANSTOWN|Gallanstown and Harlockstown|405840 407330
solar|MACROOM|Knockglass|405080
solar|KNOCKRAHA|Lysaghtstown|406580
solar|BLUNDELSTOWN|Blundelstown|406520
solar|GARBALLAGH|Gillinstown|405190
solar|ROSSPILE|Rosspile|405150
solar|TIMAHOE|Timahoe North|406590
solar|TULLABEG|Tullabeg|406470
wind|THURLES|Cnoc and Ballybay|401670 404580
wind|ATHEA|Athea and Beenanaspuck|401380 404000
wind|SHANKILL|Carrickallen|402220
wind|ARKLOW BANK|Arklow Bank|401020
wind|ARKLOW|Raheenleagh and Ballycumber|401940 404460
wind|CATH_FALL|Acres|401820
wind|BALLYLICKEY|Ballybane|406600 401790 402010
wind|TRALEE|Tralee wind farms|401000 400960 403830
wind|RATRUSSAN|Bindoo and Mountain Lodge|400050 400620
wind|BARRYMORE|Barranafaddock|401810
wind|BOGGERAGH|Boggeragh|400910 401840 401070 404340
wind|SLIEVECALLAN|Slievecallan|403770 403940 402270
wind|TRILLICK|Beam Hill and Sorne Hill|404560 400550
wind|MACROOM|Bawnmore|401150
wind|BOOLTIAGH|Booltiagh and Sorrell Island|401720 401730 403950 403800 404480
wind|LISHEEN|Lisheen and Bruckana|401700 400840 401750 404420
wind|CRANE|Ballywater|405890
wind|WATERFORD|Ballymartin|401710 401760
wind|LODGEWOOD|Castledockrell and Ballycadden|401290 401360 403390 401340
wind|LETTERKENNY|Cark and Cuillagh|403900 400030
wind|COOMAGEARLAH|Coomagearlahy|404210 400730 400731 400060
wind|CLAHANE|Pallas and Clahane|400660 401980
wind|CLOGHBOOLA|Cloghboola and Glanaruddery|404570 404490 404500 402280
wind|WEXFORD|Carnsore and Richfield|400470 400080
wind|CAUTEEN|Cappawhite and Glenough|402150 402340 401740 401250 404470
wind|GARROW|Coomacheo|400591
wind|CORDAL|Cordal and Scartaglen|402110 402130 403920 402250 402260
wind|STONESTOWN|Derrinlough|406620
wind|DROMADA|Dromada|400920
wind|GARVAGH|Garvagh and Derrysallagh|405830 400950 400940
wind|GLENLARA|Glenlara wind farms|401240 403980 404990
wind|DERRYBRIEN|Derrybrien|401440
wind|MEATH HILL|Gartnaneane and Raragh|400041 403970 405110
wind|COOMATAGGART|Grousemount and Cleanrath|403790 403810
wind|CARLOW|Gortahile|401060
wind|GLENREE|Bunnyconnellan and Black Lough|403880 403990 401280
wind|GOLAGH|Barnesmore|404450
wind|DUNDALK|Grove Hill|401890
wind|RATHKEALE|Grouselodge and Rathcahill|401090 401080
wind|KNOCKACUMMER|Knockacummer|401770
wind|TAWNAGHMORE|Killala|403750
wind|CUNGHILL|Kingsmountain|400021 400020
wind|KILL HILL|Kill Hill|401780
wind|GALWAY|Knock South|401140
wind|REAMORE|Knocknagoum|401350
wind|CHARLEVILLE|Castlepook and Knocknatallig|403930 402190
wind|KNOCKALOUGH|Knockalough|403380
wind|DUNMANWAY|Kilvinane|401950
wind|TRIEN|Knockawarriga and Tournafulla|404200 404290 400600
wind|KILPADDOGE|Kelwin and Leanamore|402300 402210
wind|LISLEA|Drumlins|406530
wind|SALTHILL|Leitir Guingaid|401500
wind|LENALEA|Lenalea|405930
wind|MULREAVY|Mulreavy and Meenadreen|401930 401920
wind|BINBANE|Airoshin and Cloghervaddy|405870 404630
wind|MEENTYCAT|Meentycat|400070
wind|IKERRIN|Monaincha|401540
wind|DALTON|Magheramore|403400
wind|TULLABRACK|Moanmore and Tullabrack|400970 402050
wind|MOUNT LUCAS|Mount Lucas and Moanvane|401690 406540
wind|MONEYPOINT|Moneypoint wind farm|402080
wind|CASTLEBAR|Raheen Barr|403740
wind|DERRYCARNEY|Cloghan|405160
wind|CLOGHER|Meenbog|404930
wind|KILCUMBER|Cloncreen|405140
wind|BELLACORICK|Oweninney and Sheskin|403760 405130 406560
wind|SLIABH BAWN|Sliabh Bawn|401900
wind|UGGOOL|Galway Wind Park|401990 401960 405210
wind|CORDERRY|Tullynamoyle|402160 402200
wind|WOODHOUSE|Woodhouse|401680
wind|CARRIGDANGAN|Carrigdangan|404330
wind|TIEVEBRACK|Cronalaght|403840
"""
# fuel | name | lat,lon | units: positions from the Global Power Plant Database
NORTH = """
gas|Ballylumford|54.844,-5.786|500283 500284 503740 503720 503730
gas|Coolkeeragh|55.044,-7.249|500040 500041
gas|Kilroot|54.725,-5.765|504110 504120
other|Kilroot turbines|54.728,-5.77|500824 500825 500820 500821
biomass|Lisahally|55.035,-7.251|501350
storage|Drumkee battery|54.46,-6.72|503950
storage|Mullavilly battery|54.38,-6.42|503960
storage|Castlereagh battery|54.56,-5.87|503350
storage|Kells battery|54.80,-6.22|503980
storage|Ballydown battery|54.36,-6.27|504250
solar|Bann Road|54.978,-6.48|501630
solar|Lisburn solar farms|54.52,-6.13|504090 501660 503400
wind|Slieve Kirk|54.92,-7.289|501160
wind|Brockaghboy|54.981,-6.765|501670
wind|Altahullion|54.967,-7.02|504060 504160
wind|Callagheen|54.418,-8.093|500020
wind|Crockagarran|54.551,-7.013|501050
wind|Hunter’s Hill|54.439,-7.341|501040
wind|Lendrum’s Bridge|54.394,-7.166|504070 504050
wind|Slieve Rushen|54.19,-7.628|503900 504230
wind|Tappaghan|54.547,-7.696|500010
wind|Slieve Divena|54.509,-7.106|500740 501550
wind|Garves|55.002,-6.565|500720
wind|Gruig|55.019,-6.286|504240
wind|Screggagh|54.462,-7.333|503850
wind|Curryfree|54.929,-7.317|501150
wind|Crighshane and Church Hill|54.647,-7.733|503830 503840 503780
wind|Carrickatane|54.895,-7.2|501190
wind|Carn Hill|54.731,-5.912|501210
wind|Dunmore and Dunbeg|55.075,-6.889|501250 503920
wind|Thornog|54.606,-7.56|503820
wind|Molly Mountain|54.198,-7.636|503860
wind|Monnaboy|54.979,-7.134|501360
wind|Cloonty|55.118,-6.396|501390
wind|Tievenameenta|54.705,-7.591|501500
wind|Ora More|54.339,-7.896|501520
wind|Eglish|54.884,-7.214|501440
wind|Long Mountain|54.984,-6.442|503810
wind|Cregganconroe|54.623,-6.979|503940
wind|Gortfinbar and Inishative|54.555,-7.015|503800 503930
wind|Corby Knowe|54.79,-6.178|501410
wind|Altamuskin|54.518,-7.103|503790
wind|Crockandun|54.739,-6.772|501710
wind|Shantavny Scotch|54.477,-7.09|501700
wind|Altaveedan|55.085,-6.258|501620
wind|Crockdun|54.569,-7.049|501430
wind|Rathsherry and Elginny Hill|54.942,-6.185|501680 501720
wind|Cornavarrow|54.568,-7.441|501750
wind|Castlecraig|54.631,-7.587|501730
wind|Teiges|54.303,-7.399|501740
wind|Craiggore and Evishagaran|54.96,-6.82|504030 504040 504460
wind|Ballykeel|54.82,-5.93|504200
wind|Murley Mountain|54.45,-7.25|504260
"""
out, seen = [], set()
def add(fuel, name, lat, lon, units):
    ids = ["GU_" + u for u in units.split()]
    dup = seen & set(ids)
    assert not dup, dup
    seen.update(ids)
    out.append({"id": "ie-" + re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-"), "name": name, "lon": lon, "lat": lat, "fuel": fuel, "units": ids})
for l in IRELAND.strip().splitlines():
    fuel, at, name, units = l.split("|")
    add(fuel, name, *AT[at], units)
for l in NORTH.strip().splitlines():
    fuel, name, at, units = l.split("|")
    add(fuel, name, *map(float, at.split(",")), units)
assert len({s["id"] for s in out}) == len(out)
assert all(51.3 < s["lat"] < 55.5 and -10.6 < s["lon"] < -5.4 for s in out)
p = pathlib.Path(__file__).resolve().parent.parent / "data/ireland.json"
p.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n")
print(len(out), "stations,", len(seen), "units")
