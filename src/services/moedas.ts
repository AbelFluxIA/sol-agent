// Moedas da estimativa de custo (RA-ROT-31): que moeda cada país usa e como achar o país de um lugar escrito.
// A lista é a das "Moedas atendidas" da regra (as que a fonte da cotação publica, lida em 24/12/2026).
// Tabela fixa: nada aqui consulta a internet. País que não está na tabela, ou cuja moeda a fonte não publica,
// fica sem moeda (null) e a estimativa sai num valor só.

// Código da moeda → nome em português
export const MOEDAS: Record<string, string> = {
  AED: 'Dirham dos Emirados Árabes Unidos', AFN: 'Afegane afegão', ALL: 'Lek albanês', AMD: 'Dram armênio', AOA: 'Kwanza angolano',
  ARS: 'Peso argentino', AUD: 'Dólar australiano', AWG: 'Florim arubano', AZN: 'Manat azeri', BAM: 'Marco conversível da Bósnia e Herzegovina',
  BBD: 'Dólar barbadense', BDT: 'Taka bengali', BHD: 'Dinar bareinita', BIF: 'Franco burundiano', BMD: 'Dólar bermudense', BND: 'Dólar bruneano',
  BOB: 'Boliviano da Bolívia', BRL: 'Real brasileiro', BSD: 'Dólar bahamense', BWP: 'Pula botsuanesa', BYN: 'Rublo bielorrusso',
  BZD: 'Dólar belizenho', CAD: 'Dólar canadense', CDF: 'Franco congolês', CHF: 'Franco suíço', CLP: 'Peso chileno', CNY: 'Yuan chinês',
  COP: 'Peso colombiano', CRC: 'Colón costarriquenho', CUP: 'Peso cubano', CVE: 'Escudo cabo-verdiano', CZK: 'Coroa tcheca',
  DJF: 'Franco djiboutiano', DKK: 'Coroa dinamarquesa', DOP: 'Peso dominicano', DZD: 'Dinar argelino', EGP: 'Libra egípcia', ERN: 'Nakfa da Eritreia',
  ETB: 'Birr etíope', EUR: 'Euro', FJD: 'Dólar fijiano', FKP: 'Libra malvinense', GBP: 'Libra esterlina', GEL: 'Lari georgiano', GHS: 'Cedi ganês',
  GIP: 'Libra de Gibraltar', GMD: 'Dalasi gambiano', GNF: 'Franco guineano', GTQ: 'Quetzal guatemalteco', GYD: 'Dólar guianense',
  HKD: 'Dólar de Hong Kong', HNL: 'Lempira hondurenha', HTG: 'Gourde haitiano', HUF: 'Florim húngaro', IDR: 'Rupia indonésia',
  ILS: 'Novo shekel israelense', INR: 'Rupia indiana', IQD: 'Dinar iraquiano', IRR: 'Rial iraniano', ISK: 'Coroa islandesa', JMD: 'Dólar jamaicano',
  JOD: 'Dinar jordaniano', JPY: 'Iene japonês', KES: 'Xelim queniano', KGS: 'Som quirguiz', KHR: 'Riel cambojano', KMF: 'Franco comoriano',
  KRW: 'Won sul-coreano', KWD: 'Dinar kuwaitiano', KYD: 'Dólar das Ilhas Cayman', KZT: 'Tenge cazaque', LAK: 'Kip laosiano', LBP: 'Libra libanesa',
  LKR: 'Rupia cingalesa', LRD: 'Dólar liberiano', LYD: 'Dinar líbio', MAD: 'Dirham marroquino', MDL: 'Leu moldávio', MGA: 'Ariary malgaxe',
  MKD: 'Dinar macedônio', MMK: 'Quiate mianmarense', MNT: 'Tugrik mongol', MOP: 'Pataca macaense', MRU: 'Ouguiya mauritana', MUR: 'Rupia mauriciana',
  MVR: 'Rupia maldivana', MWK: 'Kwacha malauiana', MXN: 'Peso mexicano', MYR: 'Ringgit malaio', MZN: 'Metical moçambicano', NGN: 'Naira nigeriana',
  NIO: 'Córdoba nicaraguense', NOK: 'Coroa norueguesa', NPR: 'Rupia nepalesa', NZD: 'Dólar neozelandês', OMR: 'Rial omanense',
  PAB: 'Balboa panamenho', PEN: 'Novo sol peruano', PGK: 'Kina papuásia', PHP: 'Peso filipino', PKR: 'Rupia paquistanesa', PLN: 'Zloty polonês',
  PYG: 'Guarani paraguaio', QAR: 'Rial catariano', RON: 'Leu romeno', RSD: 'Dinar sérvio', RUB: 'Rublo russo', RWF: 'Franco ruandês',
  SAR: 'Riyal saudita', SBD: 'Dólar das Ilhas Salomão', SCR: 'Rupia seichelense', SDG: 'Libra sudanesa', SEK: 'Coroa sueca',
  SGD: 'Dólar singapuriano', SHP: 'Libra de Santa Helena', SLE: 'Leone de Serra Leoa', SOS: 'Xelim somali', SRD: 'Dólar surinamês',
  SSP: 'Libra sul-sudanesa', STN: 'Dobra de São Tomé e Príncipe', SYP: 'Libra síria', SZL: 'Lilangeni suazi', THB: 'Baht tailandês',
  TJS: 'Somoni tadjique', TMT: 'Manat turcomeno', TND: 'Dinar tunisiano', TOP: 'Paʻanga tonganesa', TRY: 'Lira turca',
  TTD: 'Dólar de Trinidad e Tobago', TWD: 'Novo dólar taiwanês', TZS: 'Xelim tanzaniano', UAH: 'Hryvnia ucraniano', UGX: 'Xelim ugandense',
  USD: 'Dólar americano', UYU: 'Peso uruguaio', UZS: 'Som uzbeque', VES: 'Bolívar venezuelano', VND: 'Dong vietnamita', VUV: 'Vatu de Vanuatu',
  WST: 'Tala samoano', XAF: 'Franco CFA de BEAC', XCD: 'Dólar do Caribe Oriental', XCG: 'Florim caribenho', XOF: 'Franco CFA de BCEAO',
  XPF: 'Franco CFP', YER: 'Rial iemenita', ZAR: 'Rand sul-africano', ZMW: 'Kwacha zambiano', ZWG: 'Ouro do Zimbábue',
}

// País (código ISO de 2 letras) → moeda → nomes do país como aparecem num destino (português e inglês).
// Moeda null: a moeda do país não está na lista da fonte (Butão, Lesoto e Namíbia).
const PAISES: [iso: string, moeda: string | null, nomes: string][] = [
  ['AD', 'EUR', 'Andorra'],
  ['AE', 'AED', 'Emirados Árabes Unidos|United Arab Emirates|Emirados Árabes|EAU|UAE'],
  ['AF', 'AFN', 'Afeganistão|Afghanistan'],
  ['AG', 'XCD', 'Antígua e Barbuda|Antigua & Barbuda|Antigua and Barbuda|Antígua'],
  ['AI', 'XCD', 'Anguilla|Anguila'],
  ['AL', 'ALL', 'Albânia'],
  ['AM', 'AMD', 'Armênia'],
  ['AO', 'AOA', 'Angola'],
  ['AR', 'ARS', 'Argentina'],
  ['AS', 'USD', 'Samoa Americana|American Samoa'],
  ['AT', 'EUR', 'Áustria'],
  ['AU', 'AUD', 'Austrália'],
  ['AW', 'AWG', 'Aruba'],
  ['AX', 'EUR', 'Ilhas Åland|Åland Islands|Alanda|Aland'],
  ['AZ', 'AZN', 'Azerbaijão|Azerbaijan'],
  ['BA', 'BAM', 'Bósnia e Herzegovina|Bosnia & Herzegovina|Bosnia and Herzegovina|Bósnia'],
  ['BB', 'BBD', 'Barbados'],
  ['BD', 'BDT', 'Bangladesh|Bangladeche'],
  ['BE', 'EUR', 'Bélgica|Belgium'],
  ['BF', 'XOF', 'Burkina Faso|Burquina Faso'],
  ['BG', 'EUR', 'Bulgária'],
  ['BH', 'BHD', 'Bahrein|Bahrain|Barein|Barém'],
  ['BI', 'BIF', 'Burundi'],
  ['BJ', 'XOF', 'Benin|Benim'],
  ['BL', 'EUR', 'São Bartolomeu|St. Barthélemy|Saint Barthélemy'],
  ['BM', 'BMD', 'Bermudas|Bermuda'],
  ['BN', 'BND', 'Brunei'],
  ['BO', 'BOB', 'Bolívia'],
  ['BQ', 'USD', 'Bonaire, Santo Eustáquio e Saba|Caribbean Netherlands|Países Baixos Caribenhos|Bonaire'],
  ['BR', 'BRL', 'Brasil|Brazil'],
  ['BS', 'BSD', 'Bahamas|Baamas'],
  ['BT', null, 'Butão|Bhutan'],
  ['BW', 'BWP', 'Botsuana|Botswana'],
  ['BY', 'BYN', 'Belarus|Bielorrússia|Bielo-Rússia'],
  ['BZ', 'BZD', 'Belize'],
  ['CA', 'CAD', 'Canadá'],
  ['CC', 'AUD', 'Ilhas Cocos|Cocos Islands|Keeling|Ilhas dos Cocos'],
  ['CD', 'CDF', 'República Democrática do Congo|Congo - Kinshasa|RD Congo|RDC|Democratic Republic of the Congo|DR Congo'],
  ['CF', 'XAF', 'República Centro-Africana|Central African Republic'],
  ['CG', 'XAF', 'República do Congo|Congo - Brazzaville|Republic of the Congo'],
  ['CH', 'CHF', 'Suíça|Switzerland'],
  ['CI', 'XOF', 'Costa do Marfim|Côte d’Ivoire|Ivory Coast'],
  ['CK', 'NZD', 'Ilhas Cook|Cook Islands'],
  ['CL', 'CLP', 'Chile'],
  ['CM', 'XAF', 'Camarões|Cameroon'],
  ['CN', 'CNY', 'China'],
  ['CO', 'COP', 'Colômbia'],
  ['CR', 'CRC', 'Costa Rica'],
  ['CU', 'CUP', 'Cuba'],
  ['CV', 'CVE', 'Cabo Verde|Cape Verde'],
  ['CW', 'XCG', 'Curaçao|Curaçau'],
  ['CX', 'AUD', 'Ilha Christmas|Christmas Island|Ilha do Natal'],
  ['CY', 'EUR', 'Chipre|Cyprus'],
  ['CZ', 'CZK', 'Tchéquia|República Tcheca|Czechia|Chéquia|República Checa|Czech Republic'],
  ['DE', 'EUR', 'Alemanha|Germany'],
  ['DJ', 'DJF', 'Djibuti|Djibouti|Jibuti'],
  ['DK', 'DKK', 'Dinamarca|Denmark'],
  ['DM', 'XCD', 'Dominica'],
  ['DO', 'DOP', 'República Dominicana|Dominican Republic|Rep. Dominicana'],
  ['DZ', 'DZD', 'Argélia|Algeria'],
  ['EC', 'USD', 'Equador|Ecuador'],
  ['EE', 'EUR', 'Estônia'],
  ['EG', 'EGP', 'Egito|Egypt|Egipto'],
  ['EH', 'MAD', 'Saara Ocidental|Western Sahara|Sara Ocidental'],
  ['ER', 'ERN', 'Eritreia|Eritrea'],
  ['ES', 'EUR', 'Espanha|Spain'],
  ['ET', 'ETB', 'Etiópia|Ethiopia'],
  ['FI', 'EUR', 'Finlândia|Finland'],
  ['FJ', 'FJD', 'Fiji|Ilhas Fiji'],
  ['FK', 'FKP', 'Ilhas Malvinas|Falkland|Falkland Islands|Ilhas Falkland|Malvinas|Falklands'],
  ['FM', 'USD', 'Micronésia|Estados Federados da Micronésia'],
  ['FO', 'DKK', 'Ilhas Faroé|Faroe Islands'],
  ['FR', 'EUR', 'França|France'],
  ['GA', 'XAF', 'Gabão|Gabon'],
  ['GB', 'GBP', 'Reino Unido|United Kingdom|Inglaterra|Escócia|País de Gales|Irlanda do Norte|Grã-Bretanha|UK|England|Scotland|Wales|Northern Ireland|Great Britain'],
  ['GD', 'XCD', 'Granada|Grenada'],
  ['GE', 'GEL', 'Geórgia'],
  ['GF', 'EUR', 'Guiana Francesa|French Guiana'],
  ['GG', 'GBP', 'Guernsey|Guernesey'],
  ['GH', 'GHS', 'Gana|Ghana'],
  ['GI', 'GIP', 'Gibraltar'],
  ['GL', 'DKK', 'Groenlândia|Greenland|Gronelândia'],
  ['GM', 'GMD', 'Gâmbia'],
  ['GN', 'GNF', 'Guiné|Guinea'],
  ['GP', 'EUR', 'Guadalupe|Guadeloupe'],
  ['GQ', 'XAF', 'Guiné Equatorial|Equatorial Guinea'],
  ['GR', 'EUR', 'Grécia|Greece'],
  ['GT', 'GTQ', 'Guatemala'],
  ['GU', 'USD', 'Guam|Guame'],
  ['GW', 'XOF', 'Guiné-Bissau|Guinea-Bissau'],
  ['GY', 'GYD', 'Guiana|Guyana'],
  ['HK', 'HKD', 'Hong Kong|Hong Kong SAR China|Hong Kong, RAE da China'],
  ['HN', 'HNL', 'Honduras'],
  ['HR', 'EUR', 'Croácia|Croatia'],
  ['HT', 'HTG', 'Haiti'],
  ['HU', 'HUF', 'Hungria|Hungary'],
  ['ID', 'IDR', 'Indonésia'],
  ['IE', 'EUR', 'Irlanda|Ireland|República da Irlanda'],
  ['IL', 'ILS', 'Israel'],
  ['IM', 'GBP', 'Ilha de Man|Isle of Man'],
  ['IN', 'INR', 'Índia'],
  ['IQ', 'IQD', 'Iraque|Iraq'],
  ['IR', 'IRR', 'Irã|Iran|Irão'],
  ['IS', 'ISK', 'Islândia|Iceland'],
  ['IT', 'EUR', 'Itália|Italy'],
  ['JE', 'GBP', 'Jersey'],
  ['JM', 'JMD', 'Jamaica'],
  ['JO', 'JOD', 'Jordânia|Jordan'],
  ['JP', 'JPY', 'Japão|Japan'],
  ['KE', 'KES', 'Quênia|Kenya'],
  ['KG', 'KGS', 'Quirguistão|Kyrgyzstan|Quirguízia'],
  ['KH', 'KHR', 'Camboja|Cambodia'],
  ['KI', 'AUD', 'Quiribati|Kiribati'],
  ['KM', 'KMF', 'Comores|Comoros'],
  ['KN', 'XCD', 'São Cristóvão e Névis|St. Kitts & Nevis|St. Kitts and Nevis|St. Kitts e Nevis|Saint Kitts & Nevis|São Cristóvão e Neves|Saint Kitts and Nevis|St Kitts'],
  ['KR', 'KRW', 'Coreia do Sul|South Korea'],
  ['KW', 'KWD', 'Kuwait|Koweit'],
  ['KY', 'KYD', 'Ilhas Cayman|Cayman Islands|Ilhas Caimão|Ilhas Caimã|Cayman'],
  ['KZ', 'KZT', 'Cazaquistão|Kazakhstan'],
  ['LA', 'LAK', 'Laos'],
  ['LB', 'LBP', 'Líbano|Lebanon'],
  ['LC', 'XCD', 'Santa Lúcia|St. Lucia|Saint Lucia'],
  ['LI', 'CHF', 'Liechtenstein|Listenstaine'],
  ['LK', 'LKR', 'Sri Lanka|Sri Lanca'],
  ['LR', 'LRD', 'Libéria'],
  ['LS', null, 'Lesoto|Lesotho'],
  ['LT', 'EUR', 'Lituânia|Lithuania'],
  ['LU', 'EUR', 'Luxemburgo|Luxembourg'],
  ['LV', 'EUR', 'Letônia|Latvia'],
  ['LY', 'LYD', 'Líbia|Libya'],
  ['MA', 'MAD', 'Marrocos|Morocco'],
  ['MC', 'EUR', 'Mônaco'],
  ['MD', 'MDL', 'Moldávia|Moldova'],
  ['ME', 'EUR', 'Montenegro'],
  ['MF', 'EUR', 'São Martinho|St. Martin|Saint Martin'],
  ['MG', 'MGA', 'Madagascar'],
  ['MH', 'USD', 'Ilhas Marshall|Marshall Islands'],
  ['MK', 'MKD', 'Macedônia do Norte|North Macedonia|Macedônia'],
  ['ML', 'XOF', 'Mali'],
  ['MM', 'MMK', 'Mianmar|Myanmar|Burma|Birmânia'],
  ['MN', 'MNT', 'Mongólia'],
  ['MO', 'MOP', 'Macau|Macao SAR China|Macau, RAE da China|Macao'],
  ['MP', 'USD', 'Marianas Setentrionais|Northern Mariana Islands|Ilhas Marianas do Norte'],
  ['MQ', 'EUR', 'Martinica|Martinique'],
  ['MR', 'MRU', 'Mauritânia'],
  ['MS', 'XCD', 'Montserrat|Monserrate'],
  ['MT', 'EUR', 'Malta'],
  ['MU', 'MUR', 'Maurício|Mauritius|Maurícia|Ilhas Maurício|Ilha Maurício|Maurícias'],
  ['MV', 'MVR', 'Maldivas|Maldives|Ilhas Maldivas'],
  ['MW', 'MWK', 'Malaui|Malawi'],
  ['MX', 'MXN', 'México'],
  ['MY', 'MYR', 'Malásia|Malaysia'],
  ['MZ', 'MZN', 'Moçambique|Mozambique'],
  ['NA', null, 'Namíbia'],
  ['NC', 'XPF', 'Nova Caledônia|New Caledonia'],
  ['NE', 'XOF', 'Níger'],
  ['NG', 'NGN', 'Nigéria'],
  ['NI', 'NIO', 'Nicarágua'],
  ['NL', 'EUR', 'Países Baixos|Holanda|Netherlands|Holland|The Netherlands'],
  ['NO', 'NOK', 'Noruega|Norway'],
  ['NP', 'NPR', 'Nepal'],
  ['NR', 'AUD', 'Nauru'],
  ['NU', 'NZD', 'Niue'],
  ['NZ', 'NZD', 'Nova Zelândia|New Zealand'],
  ['OM', 'OMR', 'Omã|Oman'],
  ['PA', 'PAB', 'Panamá'],
  ['PE', 'PEN', 'Peru'],
  ['PF', 'XPF', 'Polinésia Francesa|French Polynesia'],
  ['PG', 'PGK', 'Papua-Nova Guiné|Papua New Guinea'],
  ['PH', 'PHP', 'Filipinas|Philippines'],
  ['PK', 'PKR', 'Paquistão|Pakistan'],
  ['PL', 'PLN', 'Polônia|Poland'],
  ['PM', 'EUR', 'São Pedro e Miquelão|St. Pierre & Miquelon|St. Pierre and Miquelon|St. Pierre e Miquelon|Saint Pierre & Miquelon'],
  ['PR', 'USD', 'Porto Rico|Puerto Rico'],
  ['PS', 'ILS', 'Palestina|Palestinian Territories|Territórios palestinos|Territórios palestinianos|Palestine'],
  ['PT', 'EUR', 'Portugal'],
  ['PW', 'USD', 'Palau'],
  ['PY', 'PYG', 'Paraguai|Paraguay'],
  ['QA', 'QAR', 'Catar|Qatar'],
  ['RE', 'EUR', 'Reunião|Réunion'],
  ['RO', 'RON', 'Romênia|Romania'],
  ['RS', 'RSD', 'Sérvia|Serbia'],
  ['RU', 'RUB', 'Rússia|Federação Russa'],
  ['RW', 'RWF', 'Ruanda|Rwanda'],
  ['SA', 'SAR', 'Arábia Saudita|Saudi Arabia'],
  ['SB', 'SBD', 'Ilhas Salomão|Solomon Islands'],
  ['SC', 'SCR', 'Seicheles|Seychelles|Ilhas Seychelles'],
  ['SD', 'SDG', 'Sudão|Sudan'],
  ['SE', 'SEK', 'Suécia|Sweden'],
  ['SG', 'SGD', 'Singapura|Singapore|Cingapura'],
  ['SH', 'SHP', 'Santa Helena e Ascensão|St. Helena|Saint Helena'],
  ['SI', 'EUR', 'Eslovênia|Slovenia'],
  ['SJ', 'NOK', 'Svalbard|Svalbard & Jan Mayen|Svalbard and Jan Mayen|Svalbard e Jan Mayen'],
  ['SK', 'EUR', 'Eslováquia|Slovakia'],
  ['SL', 'SLE', 'Serra Leoa|Sierra Leone'],
  ['SM', 'EUR', 'San Marino|São Marinho'],
  ['SN', 'XOF', 'Senegal'],
  ['SO', 'SOS', 'Somália'],
  ['SR', 'SRD', 'Suriname'],
  ['SS', 'SSP', 'Sudão do Sul|South Sudan'],
  ['ST', 'STN', 'São Tomé e Príncipe|São Tomé & Príncipe|São Tomé and Príncipe|São Tomé'],
  ['SV', 'USD', 'El Salvador'],
  ['SX', 'XCG', 'Sint Maarten'],
  ['SY', 'SYP', 'Síria|Syria'],
  ['SZ', 'SZL', 'Essuatíni|Eswatini|Suazilândia|Swaziland'],
  ['TC', 'USD', 'Turcas e Caicos|Turks & Caicos Islands|Turks and Caicos Islands|Turks e Caicos Islands|Ilhas Turcas e Caicos|Turks e Caicos|Turks and Caicos'],
  ['TD', 'XAF', 'Chade|Chad'],
  ['TG', 'XOF', 'Togo'],
  ['TH', 'THB', 'Tailândia|Thailand'],
  ['TJ', 'TJS', 'Tajiquistão|Tajikistan|Tadjiquistão'],
  ['TL', 'USD', 'Timor-Leste|East Timor'],
  ['TM', 'TMT', 'Turcomenistão|Turkmenistan|Turquemenistão'],
  ['TN', 'TND', 'Tunísia'],
  ['TO', 'TOP', 'Tonga'],
  ['TR', 'TRY', 'Turquia|Türkiye|Turkey'],
  ['TT', 'TTD', 'Trinidad e Tobago|Trinidad & Tobago|Trinidad and Tobago|Trindade e Tobago'],
  ['TV', 'AUD', 'Tuvalu'],
  ['TW', 'TWD', 'Taiwan'],
  ['TZ', 'TZS', 'Tanzânia'],
  ['UA', 'UAH', 'Ucrânia|Ukraine'],
  ['UG', 'UGX', 'Uganda'],
  ['US', 'USD', 'Estados Unidos|United States|EUA|Estados Unidos da América|USA|United States of America'],
  ['UY', 'UYU', 'Uruguai|Uruguay'],
  ['UZ', 'UZS', 'Uzbequistão|Uzbekistan|Usbequistão'],
  ['VA', 'EUR', 'Vaticano|Vatican City|Cidade do Vaticano|Vatican'],
  ['VC', 'XCD', 'São Vicente e Granadinas|St. Vincent & Grenadines|St. Vincent and Grenadines|St. Vincent e Grenadines|Saint Vincent & Grenadines|Saint Vincent and the Grenadines'],
  ['VE', 'VES', 'Venezuela'],
  ['VG', 'USD', 'Ilhas Virgens Britânicas|British Virgin Islands'],
  ['VI', 'USD', 'Ilhas Virgens Americanas|U.S. Virgin Islands|Ilhas Virgens dos EUA'],
  ['VN', 'VND', 'Vietnã|Vietnam|Vietname'],
  ['VU', 'VUV', 'Vanuatu'],
  ['WF', 'XPF', 'Wallis e Futuna|Wallis & Futuna|Wallis and Futuna'],
  ['WS', 'WST', 'Samoa'],
  ['XK', 'EUR', 'Kosovo'],
  ['YE', 'YER', 'Iêmen|Yemen'],
  ['YT', 'EUR', 'Mayotte|Maiote'],
  ['ZA', 'ZAR', 'África do Sul|South Africa'],
  ['ZM', 'ZMW', 'Zâmbia'],
  ['ZW', 'ZWG', 'Zimbábue|Zimbabwe'],
]

export const MOEDA_DO_BRASIL = 'BRL'

const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

const MOEDA_POR_PAIS = new Map(PAISES.map(([iso, moeda]) => [iso, moeda]))
const PAIS_POR_NOME = new Map<string, string>()
for (const [iso, , nomes] of PAISES) for (const n of nomes.split('|')) { const k = semAcento(n); if (k && !PAIS_POR_NOME.has(k)) PAIS_POR_NOME.set(k, iso) }

const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' '))
const ESTADOS = new Set(['acre', 'alagoas', 'amapa', 'amazonas', 'bahia', 'ceara', 'distrito federal', 'espirito santo', 'goias', 'maranhao', 'mato grosso',
  'mato grosso do sul', 'minas gerais', 'para', 'paraiba', 'parana', 'pernambuco', 'piaui', 'rio de janeiro', 'rio grande do norte', 'rio grande do sul',
  'rondonia', 'roraima', 'santa catarina', 'sao paulo', 'sergipe', 'tocantins'])
// "Geórgia" também é estado dos Estados Unidos e "Granada" é cidade da Espanha: depois de uma cidade, não decidem
const NAO_DECIDEM = new Set(['georgia', 'granada'])
// Território → país a que pertence: "Macau, China" é Macau
const PERTENCE_A: Record<string, string> = {
  HK: 'CN', MO: 'CN', GP: 'FR', MQ: 'FR', GF: 'FR', RE: 'FR', YT: 'FR', BL: 'FR', MF: 'FR', PM: 'FR', NC: 'FR', PF: 'FR', WF: 'FR',
  PR: 'US', VI: 'US', GU: 'US', AS: 'US', MP: 'US', AW: 'NL', CW: 'NL', SX: 'NL', BQ: 'NL',
  GI: 'GB', GG: 'GB', JE: 'GB', IM: 'GB', BM: 'GB', KY: 'GB', VG: 'GB', AI: 'GB', MS: 'GB', TC: 'GB', FK: 'GB', SH: 'GB',
  GL: 'DK', FO: 'DK', AX: 'FI', SJ: 'NO', CX: 'AU', CC: 'AU', CK: 'NZ', NU: 'NZ',
}

export const ehMoeda = (codigo: unknown): codigo is string => typeof codigo === 'string' && Object.prototype.hasOwnProperty.call(MOEDAS, codigo)

/** Moeda do país (código ISO de 2 letras). null = país fora da tabela ou sem moeda na lista. */
export function moedaDoPais(iso: string | null | undefined): string | null {
  return (iso && MOEDA_POR_PAIS.get(iso.trim().toUpperCase())) || null
}

/**
 * Países de um lugar escrito, do jeito que o destino e a cidade de origem ficam gravados:
 * "João Pessoa - PB" → ['BR'] · "Praga - República Tcheca" → ['CZ'] · "Lisboa, Portugal" → ['PT'] · "Portugal e Espanha" → ['PT', 'ES'].
 * Só olha o estado e o país que estão ESCRITOS (não conhece cidades): "Paris" sozinho devolve lista vazia.
 * Lista vazia = não deu para saber. Nunca chuta o Brasil.
 */
export function paisesDoLugar(texto: string | null | undefined): string[] {
  const t = (texto ?? '').trim()
  if (!t) return []
  const semRepetir = (l: string[]) => l.filter((x, i) => l.indexOf(x) === i)
  const trechos = t.split(/\s+(?:e|and|&|\+)\s+|\s*(?:→|->|;|\|)\s*/i).filter(x => x.trim())
  const porTrecho = trechos.length > 1 ? semRepetir(trechos.flatMap(paisesDeUmTrecho)) : []
  if (porTrecho.length > 1) return porTrecho
  const inteiro = paisesDeUmTrecho(t) // "Trinidad e Tobago", "Bósnia e Herzegovina": o "e" faz parte do nome
  return inteiro.length ? inteiro : porTrecho
}

function paisesDeUmTrecho(trecho: string): string[] {
  // "João Pessoa-PB" e "João Pessoa – PB" valem como "João Pessoa, PB"
  const pedacos = trecho.replace(/\s*[-–—]\s*([A-Za-z]{2})\s*$/, ', $1').split(/\s*[,/()]\s*|\s+[-–—]\s+/).map(p => p.trim()).filter(Boolean)
  if (!pedacos.length) return []
  if (pedacos.length === 1) {
    const n = semAcento(pedacos[0])
    if (ehFrancaSemCedilha(pedacos[0])) return []
    const iso = PAIS_POR_NOME.get(n) ?? (ESTADOS.has(n) ? 'BR' : null)
    return iso ? [iso] : []
  }
  if (UFS.has(pedacos[pedacos.length - 1].toUpperCase()) || pedacos.slice(1).some(p => ESTADOS.has(semAcento(p)))) return ['BR']
  const escritos = pedacos.flatMap(p => {
    const n = semAcento(p)
    if (ehFrancaSemCedilha(p) || NAO_DECIDEM.has(n)) return []
    const iso = PAIS_POR_NOME.get(n)
    return iso ? [iso] : []
  })
  return escritos.filter((iso, i) => escritos.indexOf(iso) === i && !escritos.some(outro => PERTENCE_A[outro] === iso))
}

// "Franca" é cidade de São Paulo e "França" é o país: só a cedilha separa os dois
function ehFrancaSemCedilha(p: string): boolean {
  return semAcento(p) === 'franca' && !/ç/i.test(p)
}

/**
 * Moeda de um lugar escrito, quando dá para saber e é uma só. Países diferentes com a mesma moeda
 * (Portugal e Espanha) valem; com moedas diferentes, ou com um país sem moeda na tabela, devolve null.
 */
export function moedaDoLugar(texto: string | null | undefined): string | null {
  const moedas = paisesDoLugar(texto).map(moedaDoPais)
  return moedas.length && moedas[0] && moedas.every(m => m === moedas[0]) ? moedas[0] : null
}
