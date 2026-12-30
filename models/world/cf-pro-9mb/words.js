// Synthetic non-geographic vocabulary. A personal name or common noun
// can match a town perfectly, so require context for these collisions.
const commonWords = new Set(
  `
  john jane joe alex alexander alice amy andrew anna anthony ben bill bob brian carol charles chris christopher
  dan daniel david dave elizabeth emily emma eric frank george grace harry henry jack james jennifer jessica
  jim joseph josh julia kate kevin laura linda lisa lucy mark maria martin mary matt matthew michael mike
  nick oliver paul peter richard robert rose ryan sam sarah steve steven susan thomas tom william
  smith jones jackson miller johnson williams davis wilson anderson moore taylor thompson harris clark
  january february march april may june july august september october november december
  monday tuesday wednesday thursday friday saturday sunday yesterday morning evening night week weekend
  spring summer autumn fall winter sunny rain storm snow hot cold weather wind rainbow cloud sky
  pink yellow grey gray purple gold silver light dark tree wood grass sand rock stone fire air star moon
  bird dog cat fish horse bear lion tiger fox wolf duck chicken mouse eagle rabbit sheep cow bird deer
  venus jupiter saturn mercury pluto galaxy universe space planet peace hope joy faith luck dream life death
  bread milk wine beer tea cheese cake chicken juice salt sugar honey chocolate rice fruit tomato lemon banana
  android tesla ford toyota nike disney walmart starbucks mcdonalds meta uber twitter instagram linkedin
  windows linux python java rust ruby docker chatgpt openai code science math education school sports art
  news video movie game car train bike bus boat flight train plane airport money united national international
  aaa abc def xyz lol omg brb idk asap fyi tba tbd tbc btw wtf qwe asd cnn nyt bbc nasa atm usb
  usd eur cad aud gbp apps api sql html http pdf gps ceo nba nfl vip cpu gpu computer website tech
  utc gmt edt pdt cdt mdt cet bst pst cst mst mail email post letter balloon strawberry sauce
  driver manager engineer developer designer customer client visitor user admin acme grocery hardware
  pasta dinner breakfast lunch soup cheese meat goods great better good worst terrible bad perfect
  cathedral castle square bridge fountain tower highway freeway boulevard mountains parks oceans
  sample random example demo hidden unavailable anonymous unspecified internet internet noise null nan idk
  random testing text lorem ipsum blank nothing empty invalid street road island country village county district
  english french german spanish italian mexican japanese chinese indian korean greek russian dutch american
  saint santa san las los villa port mount metropolitan college avenue lane terrace boulevard shopping mall
  temple town hall sunset sunrise union freedom liberty capital heaven chase target alfred simon serena mason
  cinema theater theatre family plain high low short more less fast slow daily walk running swimming golf
  wedding trip travel school lessons story paper office desk chair table cash power lead front mine corn rice
  inside outside nearby everywhere anywhere nowhere east west north south right left up down stop start
`
    .trim()
    .split(/\s+/),
)
export function ordinary(s) {
  const words = s.toLowerCase().replace(/^the /, "").split(/\s+/)
  return words.length <= 3 && words.every((w) => commonWords.has(w))
}

// A chain of qualifiers and feature types can itself be a registered
// sight, even when the query lacks any identifying name.
const types = new Set(
  `
  a an the and or de del la of in on at to for my our your his their local near me here this that no
  big small old new town central first second third main high low upper lower middle down downtown
  federal university state city town village county district national international regional public private
  north south east west northern southern western eastern grand royal green blue red white black
  face cross star rock point front side top end home world earth office work airport airport terminal bus train metro railway police station mall center
  centre hall place shop store hotel house hospital school church bank market street road avenue drive lane
  library art medical civic community building international green red blue white black united general
  hill lake garden river royal golden silver saint north south valley capital colonial metro east west
  residence station garden square tower palace castle plaza beach temple church museum mosque theater
  memorial monument hospital university college cathedral school club stadium hotel resort apartments
  restaurant cafe bar club library park square museum garden theatre beach stadium bridge farm building
  test example unknown random sample data anywhere somewhere name address somewhere anywhere nowhere
`
    .trim()
    .split(/\s+/),
)
export function genericPhrase(s) {
  const tokens = s.toLowerCase().split(/[\s,.-]+/)
  return tokens.length > 1 && tokens.every((w) => types.has(w))
}
