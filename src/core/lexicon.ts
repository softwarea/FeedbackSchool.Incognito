// Word lists that the rules work with. They are plain data on purpose: a further
// language is a further list, not a change to the rules.

const split = (s: string) => s.trim().split(/\s+/);

/** Given names that are recognised in running text, by gender for choosing a fitting invented one. */
export const FEMALE_GIVEN_NAMES = new Set(split(`
Anna Anne Annette Antje Barbara Bärbel Beate Bettina Birgit Brigitte Carla Carina Carmen Caroline Charlotte Christa
Christiane Christina Christine Claudia Cornelia Dagmar Daniela Doris Dorothea Edith Elena Elisabeth Elke Ella Elke Emilia
Emily Emma Erika Eva Franziska Frauke Friederike Gabi Gabriele Gerda Gisela Greta Gudrun Hanna Hannah Heike Helena Helga
Hildegard Ilse Ines Inga Ingrid Irene Iris Isabel Isabell Jana Janina Jasmin Jessica Johanna Jule Julia Juliane Jutta Karin
Katharina Kathrin Katja Katrin Kerstin Klara Kristina Laura Lea Lena Leonie Lina Lisa Luisa Luise Maike Manuela Mareike
Margarete Maria Marie Marina Marion Marlene Martina Melanie Mia Michaela Miriam Monika Nadine Natalie Nicole Nina Nora
Paula Petra Pia Ramona Regina Renate Rita Ronja Rosemarie Ruth Sabine Sandra Sara Sarah Saskia Silke Simone Sofia Sophia
Sophie Stefanie Stephanie Susanne Svenja Tanja Theresa Tina Ulrike Ursula Ute Vanessa Vera Verena Viktoria Waltraud Wiebke
Yvonne
Ayşe Aylin Ayla Büşra Derya Dilara Ebru Elif Emine Esra Fatma Gül Gülay Hatice Melek Merve Nur Özlem Selin Sevgi Songül
Tuğba Zeynep Zehra Yasemin Hülya Sibel Filiz Leyla
Amina Aisha Fatima Hanan Leila Mariam Maryam Nour Rania Salma Samira Yasmin Zainab Noor Huda
Agnieszka Anja Danuta Ewa Joanna Katarzyna Magdalena Małgorzata Monika Natalia Olga Tatjana Swetlana Irina Jelena Ljudmila
Oksana Galina Nadja Natascha Svetlana Ana Ivana Jovana Marija Milica Snežana Dragana Mirela Elena Adriana Ioana
Giulia Francesca Chiara Alessandra Valentina Federica Sofia Lucia Carmen Isabel Laura Marta Pilar Rosa Inês Beatriz
Sophie Camille Chloé Léa Manon Élodie Amélie Aurélie Nathalie Sylvie Brigitte
Emily Olivia Jessica Jennifer Rebecca Rachel Hannah Megan Lauren Charlotte Amy Kate Sarah Emma
Mai Lan Linh Hoa Thu Huong Ngoc Mei Yuki Akiko Hana
`));

export const MALE_GIVEN_NAMES = new Set(split(`
Achim Adrian Alexander Andreas Anton Armin Arne Axel Benedikt Benjamin Bernd Bernhard Björn Bruno Carsten Christian
Christoph Claus Daniel David Dennis Dieter Dirk Dominik Elias Emil Erik Ernst Fabian Felix Finn Florian Frank Franz
Friedrich Georg Gerd Gerhard Günter Günther Hans Harald Heiko Heinz Helmut Hendrik Henning Henrik Herbert Holger Horst
Hubert Ingo Jakob Jan Jannik Jens Jochen Johann Johannes Jonas Jonathan Jörg Josef Julian Jürgen Kai Karl Karsten Kevin
Klaus Konrad Kurt Lars Leon Leonard Lukas Lutz Malte Manfred Marc Marcel Marco Mario Markus Martin Mathias Matthias Max
Maximilian Michael Moritz Niklas Nils Norbert Ole Oliver Oskar Pascal Patrick Paul Peter Philipp Rainer Ralf Reinhard
René Richard Robert Roland Rolf Rüdiger Sebastian Simon Stefan Steffen Stephan Sven Theo Thomas Thorsten Tim Timo Tobias
Tom Torsten Ulrich Uwe Volker Walter Werner Wilhelm Wolfgang
Ahmet Ali Burak Can Cem Deniz Emre Erkan Fatih Hakan Hasan Hüseyin İbrahim Kemal Mehmet Murat Mustafa Osman Ömer Serkan
Tarık Tolga Uğur Volkan Yusuf Yunus Kerem Arda Baran Efe
Ahmad Ahmed Hamza Hassan Ibrahim Karim Khalid Mahmoud Mohamed Mohammed Muhammad Omar Rami Samir Tarek Youssef Yousef Bilal
Adam Andrzej Krzysztof Marek Paweł Piotr Tomasz Wojciech Jakub Dmitri Dimitri Igor Iwan Ivan Oleg Sergej Sergei Wladimir
Alexej Nikolai Juri Bogdan Dragan Goran Milan Nikola Zoran Stefan Mihai Andrei Ion
Giuseppe Giovanni Marco Luca Matteo Alessandro Francesco Lorenzo Antonio Carlos Javier José Juan Miguel Pablo Diego João
Pierre Jean Louis Hugo Lucas Mathieu Nicolas Julien Olivier François
James John William George Henry Jack Harry Charlie Oliver Thomas Daniel Matthew Andrew
Minh Tuan Duc Hung Nam Long Quang Hiro Kenji Takashi Wei Jun
`));

/** Words that look like a given name but are words at school. They never start a name. */
export const NOT_A_NAME = new Set(split(`
Deutsch Mathematik Englisch Französisch Biologie Physik Chemie Geschichte Erdkunde Sport Kunst Musik Informatik Religion
Ethik Latein Spanisch Philosophie Politik Wirtschaft Technik Klasse Stunde Raum Montag Dienstag Mittwoch Donnerstag Freitag
Samstag Sonntag Januar Februar März April Juni Juli August September Oktober November Dezember Schule Stundenplan Kollegium
Lehrkraft Lehrer Lehrerin Schüler Schülerin Fach Fächer Name Vorname Nachname Kürzel Liste Seite Schuljahr Halbjahr
`));

/** Courtesy and role words after which a name follows. */
export const TITLE_WORDS = split(`
Frau Herr Herrn Fr. Hr. Dr. Prof. Mag. Ms. Mr. Mrs. Miss Mme. Mme Madame Monsieur M. Bay Bayan Pan Pani Sig. Sig.ra Sra. Sr.
Klassenleitung: Klassenleitung Klassenlehrer: Klassenlehrerin: Klassenlehrer Klassenlehrerin Lehrkraft: Lehrer: Lehrerin:
Ansprechpartner: Ansprechpartnerin: Ansprechpartner Ansprechpartnerin Schulleiter: Schulleiterin: Schulleiter Schulleiterin
Konrektor Konrektorin Rektor Rektorin Stellvertretung: Tutor: Tutorin: Mentor: Mentorin: Betreuung: Vertretung:
`);

/** Header words that make a table column hold names of people. */
export const NAME_HEADERS = [
  /^(voll(st(ä|ae)ndiger)?\s*)?name$/i, /^nach-?name$/i, /^vor-?name$/i, /^familienname$/i, /^ruf-?name$/i,
  /^lehr(kraft|kr(ä|ae)fte|er|erin|erinnen)$/i, /^lehrer\/?in(nen)?$/i, /^klassen(leitung|lehrer|lehrerin|lehrkraft)$/i,
  /^sch(ü|ue)ler(in|innen)?$/i, /^name,?\s*vorname$/i, /^vorname,?\s*name$/i, /^kolleg(e|in|en|innen)$/i,
  /^ansprechpartner(in)?$/i, /^tutor(in)?$/i, /^betreuer(in)?$/i, /^person$/i, /^erziehungsberechtigte?r?$/i,
  /^(vater|mutter|eltern)$/i, /^teacher$/i, /^student$/i, /^(first|last|full|given|family)\s*name$/i, /^surname$/i,
];
export const FIRST_NAME_HEADERS = [/^vor-?name$/i, /^ruf-?name$/i, /^(first|given)\s*name$/i];
export const LAST_NAME_HEADERS = [/^nach-?name$/i, /^familienname$/i, /^(last|family)\s*name$/i, /^surname$/i];
export const KEY_HEADERS = [/^k(ü|ue|u)rzel$/i, /^lehrer-?k(ü|ue|u)rzel$/i, /^k(ü|ue)rz\.?$/i, /^abk(ü|ue)rzung$/i, /^initialen$/i, /^code$/i, /^lehrer$/i, /^lk$/i];
export const EMAIL_HEADERS = [/e-?mail/i, /^mail$/i];
export const TEACHER_CONTEXT = /lehr|kolleg|klassenleit|k(ü|ue)rzel|tutor|unterricht|teacher|staff/i;
export const STUDENT_CONTEXT = /sch(ü|ue)ler|student|pupil|kind(er)?$/i;

/** Subject codes as German timetables write them. Never mistaken for a teacher's key. */
export const SUBJECT_CODES = new Set(split(`
D DE DEU M MA MAT E EN ENG F FR FRZ L LA LAT S SP SPA SN I IT ITA RU RUS TR TÜR GR GRI CHI JAP NL POR PL
BI BIO PH PHY CH CHE NW NAWI NWT NT MNT GE GES G EK ERD GEO AK GG GL GPG GSW PO POL PB POWI SOWI SW SK WI WIPO WIR WRS
WAT WAH AL ARB TC TE TEC TX HW HAUS ER KR RK EV KATH REL RE RL ETH ET PHIL PPL PP LER WN WP WPU WPF DS LIT KU KUN BK MU MUS
SPO INF IF ITG IMP INFO ME MED FÖ FÖR FD FM DAZ DAF SEM PJ PK PRO PS PSY PA PÄD ERZ NAT KL KLR KLS AG LK GK ZK VK EF Q1 Q2
SU HSU WK WTH BNT BTV EWG WBS MuK VWL BWL RW REWE STE ORG BS WiN SoL OS
`));

/** Days and other short words that are written in capitals and are not people. */
export const NOT_A_KEY = new Set(split(`
MO DI MI DO FR SA SO MON TUE WED THU FRI SAT SUN MONTAG DIENSTAG MITTWOCH DONNERSTAG FREITAG STD NR KW UHR AB BIS UND
ODER MIT VON FÜR DER DIE DAS DEN DEM EIN EINE IST NEU ALT JA NEIN OK AG PDF CSV XLS DOC USA EU UN BRD NRW BW BY HE HH HB
NI RP SL SN ST SH TH MV BE BB TEL FAX WWW HTTP HTTPS PC IT KI AI CO GMBH EV MBH ZB BZW USW GGF CA ID IV VI VII VIII IX XI
XII II III TV WC DIN ISO PLZ ORT RAUM AULA HALLE MENSA SEK BBS IGS KGS VS GS RS HS OBS MS FOS BOS UNTIS GPU TT MM JJJJ
EUR USD CHF GBP TRY PLN UTC CET MEZ CEST MESZ AM PM ENDE START ZEIT PAUSE ALLE KEIN KEINE ENTFALL ENTFÄLLT VERTRETUNG FREI ABI ABITUR SV SEK
`));

/** Words that close a letter; the next line is often the sender. */
export const SIGN_OFF = /^(viele|liebe|beste|freundliche|herzliche|mit freundlichen|sonnige)?\s*(gr(ü|ue)(ß|ss)e|gru(ß|ss))[,!.]?$|^(best regards|kind regards|regards|cheers|bien à vous|cordialement|saygılarımla)[,!.]?$/i;

/** Kinds of school. A name after them names the school. */
export const SCHOOL_TYPES = [
  "Integrierte Gesamtschule", "Kooperative Gesamtschule", "Berufsbildende Schulen", "Berufsbildende Schule",
  "Grundschule", "Gesamtschule", "Gymnasium", "Realschule plus", "Realschule", "Oberschule", "Hauptschule", "Mittelschule",
  "Werkrealschule", "Sekundarschule", "Gemeinschaftsschule", "Stadtteilschule", "Förderschule", "Förderzentrum",
  "Berufskolleg", "Berufsschule", "Fachoberschule", "Berufsoberschule", "Wirtschaftsschule", "Abendgymnasium", "Kolleg",
  "Schulzentrum", "Waldorfschule", "Montessorischule", "Montessori-Schule", "Volksschule", "Primarschule", "Kantonsschule",
  "Regionalschule", "Regelschule", "Lyzeum", "Lycée", "Collège", "High School", "Academy", "College", "Schule",
];
/** Words inside a school's name that say nothing about which school it is. */
export const SCHOOL_FILLER = new Set(split(`
am an der den dem im in zu zum zur auf bei von vom und für St. Sankt Stadt Städtisches Städtische Städt. Bischöfliches
Bischöfliche Private Privates Evangelisches Evangelische Katholisches Katholische Freie Freies Staatliches Staatliche
Neues Neue Altes Alte Nord Süd Ost West
`));

/** Invented names for the copies. Chosen common enough to look normal and to fit any language. */
export const PSEUDO_FEMALE = split(`
Lena Mara Julia Lea Nora Clara Marie Ella Ida Lotta Paula Frieda Greta Hanna Jana Kira Leonie Lisa Lucia Maja Nele Romy
Tessa Thea Vera Wiebke Zoe Alma Edda Ina Karla Linda Merle Nina Pia Rosa Selma Svea Tilda Ute Wanda Yara
`);
export const PSEUDO_MALE = split(`
Jonas Paul Ben Elias Finn Luca Noah Theo Emil Anton Jakob Karl Leo Moritz Oskar Till Vincent Bruno Carl Fabian Henrik
Ivo Jannis Kilian Lennart Malte Nils Ole Piet Rafael Silas Tom Ulf Valentin Wim Arne Bastian Claas Dario Eik
`);
export const PSEUDO_SURNAMES = split(`
Kramer Berger Seidel Albrecht Winter Sommer Brandl Kessler Lorenz Vogt Engel Pohl Horn Kuhn Busch Bauer Franke Ludwig
Haas Simon Böhm Krause Arnold Martens Thiel Wendt Ritter Funke Kühn Jansen Roth Stein Brinkmann Kraft Graf Petersen Lang
Ebert Marx Beck Frey Moser Wolff Baumann Hahn Fuchs Peters Schulze Voigt Sauer Pfeiffer Lindner Heinrich Lehner Gross
Dietrich Kunze Ott Hofmann Seifert Dorn Brandt Kaiser Menzel Reuter Siebert Stark Ulrich Wagner Weiss Zimmer Adler Bergmann
Christ Dahl Eckert Falk Gerlach Hartung Imhof Jung Kopp Lutz Mayer Nagel Oswald Prinz Quast Rausch Scholz Tews Unger Vogel
Wirth Zeller
`);
