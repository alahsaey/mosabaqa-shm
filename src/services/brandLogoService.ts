import { Category, Question } from '../types';

export interface BrandLogoSpec {
  slug: string;
  displayName: string;
  color: string; // Hex without #
  aliases: string[];
  /** True ONLY if the icon/SVG is a pure visual emblem with zero spelled-out brand name text */
  symbolOnly?: boolean;
  /** Authentic, text-free inline SVG markup (100% offline resilient) */
  inlineSvg?: string;
}

export interface ResolvedQuestionVisual {
  isLogoCategory: boolean;
  isVisualRequired: boolean;
  hasVisual: boolean;
  /** Prefer authentic text-free inline SVG over external URLs */
  preferInlineSvg: boolean;
  /** When displaying an unverified raster logo image, gently crop the bottom area where brand wordmarks often sit */
  cropBottomWordmark: boolean;
  primaryImageUrl: string;
  secondaryImageUrl: string;
  inlineSvg: string;
  brandSlug: string;
  displayText: string;
  cleanedSpoiler: boolean;
}

// ---------------------------------------------------------------------------
// 1. Hand-Crafted Authentic Text-Free Vector Emblems (Zero-Latency, 100% Offline)
// ---------------------------------------------------------------------------
const INLINE_BRAND_SVGS: Record<string, string> = {
  audi: `<svg viewBox="0 0 280 100" xmlns="http://www.w3.org/2000/svg" fill="none">
    <circle cx="52" cy="50" r="34" stroke="#111827" stroke-width="9"/>
    <circle cx="110" cy="50" r="34" stroke="#111827" stroke-width="9"/>
    <circle cx="168" cy="50" r="34" stroke="#111827" stroke-width="9"/>
    <circle cx="226" cy="50" r="34" stroke="#111827" stroke-width="9"/>
  </svg>`,

  mercedes: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg" fill="none">
    <circle cx="70" cy="70" r="58" stroke="#1E293B" stroke-width="7"/>
    <circle cx="70" cy="70" r="51" stroke="#94A3B8" stroke-width="2"/>
    <polygon points="70,15 77,64 118,98 70,76 22,98 63,64" fill="#1E293B"/>
    <polygon points="70,15 77,64 70,70" fill="#64748B"/>
    <polygon points="118,98 70,76 70,70" fill="#475569"/>
    <polygon points="22,98 63,64 70,70" fill="#64748B"/>
  </svg>`,

  bmw: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <circle cx="70" cy="70" r="62" fill="#0F172A" stroke="#94A3B8" stroke-width="4"/>
    <circle cx="70" cy="70" r="42" fill="#FFFFFF" stroke="#94A3B8" stroke-width="2"/>
    <path d="M70 28 A42 42 0 0 0 28 70 L70 70 Z" fill="#0066B1"/>
    <path d="M70 112 A42 42 0 0 0 112 70 L70 70 Z" fill="#0066B1"/>
    <line x1="70" y1="28" x2="70" y2="112" stroke="#0F172A" stroke-width="2"/>
    <line x1="28" y1="70" x2="112" y2="70" stroke="#0F172A" stroke-width="2"/>
  </svg>`,

  toyota: `<svg viewBox="0 0 180 120" xmlns="http://www.w3.org/2000/svg" fill="none">
    <ellipse cx="90" cy="60" rx="76" ry="48" stroke="#DC2626" stroke-width="9"/>
    <ellipse cx="90" cy="60" rx="22" ry="44" stroke="#DC2626" stroke-width="8"/>
    <ellipse cx="90" cy="40" rx="48" ry="18" stroke="#DC2626" stroke-width="8"/>
  </svg>`,

  mitsubishi: `<svg viewBox="0 0 160 140" xmlns="http://www.w3.org/2000/svg">
    <polygon points="80,14 104,54 80,94 56,54" fill="#DC2626"/>
    <polygon points="80,94 128,94 150,132 102,132" fill="#DC2626"/>
    <polygon points="80,94 32,94 10,132 58,132" fill="#DC2626"/>
  </svg>`,

  apple: `<svg viewBox="0 0 120 140" xmlns="http://www.w3.org/2000/svg">
    <path d="M76 26 C81 18 85 11 84 4 C76 5 67 10 62 17 C57 23 54 31 55 38 C64 39 71 33 76 26 Z" fill="#111827"/>
    <path d="M98 76 C98 62 109 55 110 54 C103 44 92 43 88 42 C79 41 70 48 65 48 C60 48 53 42 45 42 C34 42 24 49 18 59 C7 78 15 107 26 123 C31 131 38 139 46 139 C54 139 58 134 67 134 C76 134 79 139 88 139 C97 139 102 131 108 123 C114 114 117 105 117 104 C117 104 98 96 98 76 Z" fill="#111827"/>
  </svg>`,

  nike: `<svg viewBox="0 0 220 90" xmlns="http://www.w3.org/2000/svg">
    <path d="M48 16 C22 46 10 71 26 80 C38 86 58 80 86 68 L206 18 L84 51 C63 57 46 57 42 46 C39 38 43 27 48 16 Z" fill="#111827"/>
  </svg>`,

  adidas: `<svg viewBox="0 0 180 120" xmlns="http://www.w3.org/2000/svg">
    <polygon points="32,106 54,106 38,76 16,89" fill="#111827"/>
    <polygon points="68,106 90,106 60,52 38,65" fill="#111827"/>
    <polygon points="104,106 126,106 82,28 60,41" fill="#111827"/>
  </svg>`,

  mcdonalds: `<svg viewBox="0 0 180 140" xmlns="http://www.w3.org/2000/svg">
    <rect x="8" y="8" width="164" height="124" rx="22" fill="#DA291C"/>
    <path d="M36 116 C36 48 56 26 70 26 C81 26 86 44 90 70 C94 44 99 26 110 26 C124 26 144 48 144 116 L128 116 C128 62 117 44 110 44 C102 44 96 64 96 108 L84 108 C84 64 78 44 70 44 C63 44 52 62 52 116 Z" fill="#FFC72C"/>
  </svg>`,

  pepsi: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <defs><clipPath id="pepsiClip"><circle cx="70" cy="70" r="56"/></clipPath></defs>
    <circle cx="70" cy="70" r="58" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="2"/>
    <g clip-path="url(#pepsiClip)">
      <rect x="14" y="14" width="112" height="112" fill="#FFFFFF"/>
      <path d="M10 14 L130 14 L130 62 C98 44 52 84 10 66 Z" fill="#E32934"/>
      <path d="M10 86 C56 106 102 68 130 82 L130 130 L10 130 Z" fill="#004B93"/>
    </g>
  </svg>`,

  mastercard: `<svg viewBox="0 0 200 120" xmlns="http://www.w3.org/2000/svg">
    <circle cx="72" cy="60" r="46" fill="#EB001B"/>
    <circle cx="128" cy="60" r="46" fill="#F79E1B"/>
    <path d="M100 24 A46 46 0 0 0 100 96 A46 46 0 0 0 100 24 Z" fill="#FF5F00"/>
  </svg>`,

  target: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <circle cx="70" cy="70" r="56" fill="#CC0000"/>
    <circle cx="70" cy="70" r="36" fill="#FFFFFF"/>
    <circle cx="70" cy="70" r="18" fill="#CC0000"/>
  </svg>`,

  microsoft: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <rect x="16" y="16" width="50" height="50" fill="#F25022"/>
    <rect x="74" y="16" width="50" height="50" fill="#7FBA00"/>
    <rect x="16" y="74" width="50" height="50" fill="#00A4EF"/>
    <rect x="74" y="74" width="50" height="50" fill="#FFB900"/>
  </svg>`,

  youtube: `<svg viewBox="0 0 180 126" xmlns="http://www.w3.org/2000/svg">
    <rect x="10" y="12" width="160" height="102" rx="28" fill="#FF0000"/>
    <polygon points="74,40 74,86 118,63" fill="#FFFFFF"/>
  </svg>`,

  spotify: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <circle cx="70" cy="70" r="58" fill="#1DB954"/>
    <path d="M38 54 C62 46 92 49 106 58" stroke="#0B192C" stroke-width="9" stroke-linecap="round" fill="none"/>
    <path d="M43 74 C63 68 87 70 99 78" stroke="#0B192C" stroke-width="8" stroke-linecap="round" fill="none"/>
    <path d="M48 93 C64 89 82 91 92 97" stroke="#0B192C" stroke-width="7" stroke-linecap="round" fill="none"/>
  </svg>`,

  shell: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <path d="M70 18 C34 18 16 46 18 74 L30 104 L46 106 L52 120 L88 120 L94 106 L110 104 L122 74 C124 46 106 18 70 18 Z" fill="#FBCE07" stroke="#DD1D21" stroke-width="8" stroke-linejoin="round"/>
    <line x1="70" y1="22" x2="70" y2="108" stroke="#DD1D21" stroke-width="5"/>
    <line x1="46" y1="28" x2="60" y2="108" stroke="#DD1D21" stroke-width="5"/>
    <line x1="94" y1="28" x2="80" y2="108" stroke="#DD1D21" stroke-width="5"/>
    <line x1="27" y1="48" x2="50" y2="104" stroke="#DD1D21" stroke-width="5"/>
    <line x1="113" y1="48" x2="90" y2="104" stroke="#DD1D21" stroke-width="5"/>
  </svg>`,

  rolex: `<svg viewBox="0 0 160 130" xmlns="http://www.w3.org/2000/svg">
    <circle cx="24" cy="30" r="8" fill="#C9A24D"/>
    <circle cx="52" cy="18" r="8" fill="#C9A24D"/>
    <circle cx="80" cy="13" r="8" fill="#C9A24D"/>
    <circle cx="108" cy="18" r="8" fill="#C9A24D"/>
    <circle cx="136" cy="30" r="8" fill="#C9A24D"/>
    <path d="M26 38 L48 92 L112 92 L134 38 L108 72 L106 27 L88 70 L80 22 L72 70 L54 27 L52 72 Z" fill="#C9A24D"/>
    <ellipse cx="80" cy="102" rx="34" ry="12" fill="none" stroke="#C9A24D" stroke-width="8"/>
  </svg>`,

  olympics: `<svg viewBox="0 0 260 130" xmlns="http://www.w3.org/2000/svg" fill="none">
    <circle cx="56" cy="48" r="30" stroke="#0081C8" stroke-width="8"/>
    <circle cx="130" cy="48" r="30" stroke="#111827" stroke-width="8"/>
    <circle cx="204" cy="48" r="30" stroke="#EE334E" stroke-width="8"/>
    <circle cx="93" cy="80" r="30" stroke="#FCB131" stroke-width="8"/>
    <circle cx="167" cy="80" r="30" stroke="#00A651" stroke-width="8"/>
  </svg>`,

  chanel: `<svg viewBox="0 0 180 120" xmlns="http://www.w3.org/2000/svg" fill="none">
    <path d="M98 30 A36 36 0 1 0 98 90" stroke="#111827" stroke-width="14" stroke-linecap="butt"/>
    <path d="M82 30 A36 36 0 1 1 82 90" stroke="#111827" stroke-width="14" stroke-linecap="butt"/>
  </svg>`,

  renault: `<svg viewBox="0 0 140 160" xmlns="http://www.w3.org/2000/svg" fill="none">
    <polygon points="70,12 122,80 70,148 18,80" stroke="#111827" stroke-width="12"/>
    <polygon points="70,36 102,80 70,124 38,80" stroke="#111827" stroke-width="9"/>
  </svg>`,

  citroen: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <polygon points="70,18 122,64 122,86 70,40 18,86 18,64" fill="#1E293B"/>
    <polygon points="70,62 122,108 122,130 70,84 18,130 18,108" fill="#1E293B"/>
  </svg>`,

  chevrolet: `<svg viewBox="0 0 220 90" xmlns="http://www.w3.org/2000/svg">
    <polygon points="24,30 78,30 84,16 136,16 142,30 196,30 182,60 142,60 136,74 84,74 78,60 10,60" fill="#D4AF37" stroke="#926C15" stroke-width="5" stroke-linejoin="round"/>
  </svg>`,

  tesla: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <path d="M22 30 C48 20 92 20 118 30 L114 38 C90 29 50 29 26 38 Z" fill="#CC0000"/>
    <path d="M28 42 C50 36 62 36 70 46 C78 36 90 36 112 42 L106 50 C92 46 84 46 80 54 L70 124 L60 54 C56 46 48 46 34 50 Z" fill="#CC0000"/>
  </svg>`,

  volkswagen: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg" fill="none">
    <circle cx="70" cy="70" r="56" stroke="#001E50" stroke-width="9"/>
    <path d="M40 30 L60 70 L70 50 L80 70 L100 30" stroke="#001E50" stroke-width="9" stroke-linejoin="round"/>
    <path d="M28 52 L58 112 L70 86 L82 112 L112 52" stroke="#001E50" stroke-width="9" stroke-linejoin="round"/>
  </svg>`,

  mazda: `<svg viewBox="0 0 160 130" xmlns="http://www.w3.org/2000/svg" fill="none">
    <ellipse cx="80" cy="65" rx="64" ry="48" stroke="#1E293B" stroke-width="9"/>
    <path d="M24 44 C46 50 66 64 80 86 C94 64 114 50 136 44" stroke="#1E293B" stroke-width="9" stroke-linecap="round"/>
  </svg>`,

  subaru: `<svg viewBox="0 0 180 110" xmlns="http://www.w3.org/2000/svg">
    <ellipse cx="90" cy="55" rx="78" ry="44" fill="#003399" stroke="#CBD5E1" stroke-width="5"/>
    <polygon points="50,28 55,48 76,54 55,60 50,80 45,60 24,54 45,48" fill="#FFFFFF"/>
    <polygon points="96,26 99,36 109,39 99,42 96,52 93,42 83,39 93,36" fill="#FFFFFF"/>
    <polygon points="122,38 125,46 133,48 125,50 122,58 119,50 111,48 119,46" fill="#FFFFFF"/>
    <polygon points="98,58 101,66 109,68 101,70 98,78 95,70 87,68 95,66" fill="#FFFFFF"/>
    <polygon points="128,60 131,68 139,70 131,72 128,80 125,72 117,70 125,68" fill="#FFFFFF"/>
    <polygon points="146,46 148,52 154,54 148,56 146,62 144,56 138,54 144,52" fill="#FFFFFF"/>
  </svg>`,

  dominos: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <g transform="rotate(-45 70 70)">
      <rect x="20" y="38" width="48" height="64" rx="8" fill="#006491"/>
      <rect x="72" y="38" width="48" height="64" rx="8" fill="#E31837"/>
      <circle cx="44" cy="58" r="7" fill="#FFFFFF"/>
      <circle cx="44" cy="82" r="7" fill="#FFFFFF"/>
      <circle cx="96" cy="70" r="8" fill="#FFFFFF"/>
    </g>
  </svg>`,

  instagram: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="igGrad" x1="0%" y1="100%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#F58529"/>
        <stop offset="50%" stop-color="#DD2A7B"/>
        <stop offset="100%" stop-color="#515BD4"/>
      </linearGradient>
    </defs>
    <rect x="14" y="14" width="112" height="112" rx="30" fill="url(#igGrad)"/>
    <rect x="32" y="32" width="76" height="76" rx="20" fill="none" stroke="#FFFFFF" stroke-width="8"/>
    <circle cx="70" cy="70" r="19" fill="none" stroke="#FFFFFF" stroke-width="8"/>
    <circle cx="93" cy="47" r="5.5" fill="#FFFFFF"/>
  </svg>`,

  telegram: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <circle cx="70" cy="70" r="58" fill="#26A5E4"/>
    <path d="M99 42 L34 67 C30 69 30 73 34 74 L51 80 L89 56 L61 84 L85 101 C88 103 92 102 93 98 L104 47 C105 43 102 40 99 42 Z" fill="#FFFFFF"/>
  </svg>`,

  whatsapp: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <circle cx="70" cy="70" r="56" fill="#25D366"/>
    <path d="M36 106 L43 85 A34 34 0 1 1 56 98 Z" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-linejoin="round"/>
    <path d="M58 52 C56 52 53 56 54 62 C56 71 67 83 78 86 C84 88 89 85 90 82 L84 76 C82 75 80 76 78 78 C72 76 66 70 64 64 C66 62 66 60 65 58 Z" fill="#FFFFFF"/>
  </svg>`,

  google: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <path d="M122 72 C122 68 122 64 121 60 L70 60 L70 82 L99 82 C98 89 94 95 88 99 L88 113 L106 113 C116 103 122 89 122 72 Z" fill="#4285F4"/>
    <path d="M70 124 C85 124 97 119 106 113 L88 99 C83 102 77 104 70 104 C56 104 44 95 40 82 L22 82 L22 97 C31 114 49 124 70 124 Z" fill="#34A853"/>
    <path d="M40 82 C39 78 38 74 38 70 C38 66 39 62 40 58 L22 58 L22 43 C18 51 16 60 16 70 C16 80 18 89 22 97 Z" fill="#FBBC05"/>
    <path d="M70 36 C78 36 85 39 91 44 L106 29 C97 21 85 16 70 16 C49 16 31 26 22 43 L40 58 C44 45 56 36 70 36 Z" fill="#EA4335"/>
  </svg>`,

  netflix: `<svg viewBox="0 0 120 140" xmlns="http://www.w3.org/2000/svg">
    <rect x="24" y="14" width="22" height="112" fill="#B1060F"/>
    <rect x="74" y="14" width="22" height="112" fill="#B1060F"/>
    <polygon points="24,14 46,14 96,126 74,126" fill="#E50914"/>
  </svg>`,

  amazon: `<svg viewBox="0 0 200 100" xmlns="http://www.w3.org/2000/svg" fill="none">
    <path d="M24 44 C64 78 128 80 172 52" stroke="#FF9900" stroke-width="11" stroke-linecap="round"/>
    <path d="M152 46 L176 50 L166 72" stroke="#FF9900" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,

  x: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <path d="M22 20 L58 20 L76 46 L100 20 L116 20 L84 56 L120 120 L84 120 L64 90 L38 120 L22 120 L56 80 Z M40 31 L93 109 L102 109 L49 31 Z" fill="#0F172A"/>
  </svg>`,

  redcross: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <rect x="52" y="18" width="36" height="104" rx="4" fill="#DC2626"/>
    <rect x="18" y="52" width="104" height="36" rx="4" fill="#DC2626"/>
  </svg>`,

  redcrescent: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <path d="M94 24 A48 48 0 1 0 94 116 A36 36 0 1 1 94 24 Z" fill="#DC2626"/>
  </svg>`,

  nationalgeographic: `<svg viewBox="0 0 120 160" xmlns="http://www.w3.org/2000/svg" fill="none">
    <rect x="24" y="16" width="72" height="128" stroke="#FFCC00" stroke-width="18"/>
  </svg>`,

  meta: `<svg viewBox="0 0 200 120" xmlns="http://www.w3.org/2000/svg" fill="none">
    <path d="M52 94 C26 94 16 74 22 50 C28 28 46 22 64 36 C78 46 88 64 100 76 C112 64 122 46 136 36 C154 22 172 28 178 50 C184 74 174 94 148 94 C132 94 118 82 100 60 C82 82 68 94 52 94 Z" stroke="#0866FF" stroke-width="14" stroke-linejoin="round"/>
  </svg>`,

  honda: `<svg viewBox="0 0 160 130" xmlns="http://www.w3.org/2000/svg" fill="none">
    <path d="M26 22 C26 14 34 12 80 12 C126 12 134 14 134 22 L126 106 C125 116 116 118 80 118 C44 118 35 116 34 106 Z" stroke="#1E293B" stroke-width="9" stroke-linejoin="round"/>
    <path d="M46 20 L54 108 M114 20 L106 108 M51 74 C66 70 94 70 109 74" stroke="#1E293B" stroke-width="11" stroke-linecap="round"/>
  </svg>`,

  hyundai: `<svg viewBox="0 0 200 110" xmlns="http://www.w3.org/2000/svg" fill="none">
    <ellipse cx="100" cy="55" rx="84" ry="42" stroke="#002C5F" stroke-width="10"/>
    <path d="M62 84 L82 26 M118 84 L138 26 M72 62 C90 54 110 56 128 48" stroke="#002C5F" stroke-width="11" stroke-linecap="round"/>
  </svg>`,

  infiniti: `<svg viewBox="0 0 200 110" xmlns="http://www.w3.org/2000/svg" fill="none">
    <ellipse cx="100" cy="55" rx="82" ry="40" stroke="#111827" stroke-width="9"/>
    <path d="M68 91 L100 32 L132 91" stroke="#111827" stroke-width="10" stroke-linejoin="round"/>
  </svg>`,

  lexus: `<svg viewBox="0 0 200 120" xmlns="http://www.w3.org/2000/svg" fill="none">
    <ellipse cx="100" cy="60" rx="82" ry="46" stroke="#111827" stroke-width="10"/>
    <path d="M108 26 L64 82 L148 82" stroke="#111827" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,

  maserati: `<svg viewBox="0 0 140 160" xmlns="http://www.w3.org/2000/svg" fill="none">
    <path d="M70 18 L70 132 M36 52 C36 86 52 94 70 94 C88 94 104 86 104 52 M46 112 L94 112 M54 128 L86 128" stroke="#0C2340" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <polygon points="70,12 62,30 78,30" fill="#0C2340"/>
    <polygon points="36,36 28,56 44,54" fill="#0C2340"/>
    <polygon points="104,36 96,54 112,56" fill="#0C2340"/>
  </svg>`,

  opel: `<svg viewBox="0 0 200 120" xmlns="http://www.w3.org/2000/svg" fill="none">
    <circle cx="100" cy="60" r="42" stroke="#111827" stroke-width="9"/>
    <path d="M22 66 L104 50 L96 70 L178 54" stroke="#111827" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,

  airbnb: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg" fill="none">
    <path d="M70 20 C54 44 26 84 34 104 C40 118 58 122 70 108 C82 122 100 118 106 104 C114 84 86 44 70 20 Z" stroke="#FF5A5F" stroke-width="10" stroke-linejoin="round"/>
    <circle cx="70" cy="84" r="14" stroke="#FF5A5F" stroke-width="9"/>
  </svg>`,

  dropbox: `<svg viewBox="0 0 180 150" xmlns="http://www.w3.org/2000/svg">
    <polygon points="54,18 14,44 54,70 90,44" fill="#0061FF"/>
    <polygon points="126,18 90,44 126,70 166,44" fill="#0061FF"/>
    <polygon points="14,96 54,122 90,96 54,70" fill="#0061FF"/>
    <polygon points="166,96 126,70 90,96 126,122" fill="#0061FF"/>
    <polygon points="54,129 90,104 126,129 90,146" fill="#0061FF"/>
  </svg>`,

  bluetooth: `<svg viewBox="0 0 140 160" xmlns="http://www.w3.org/2000/svg" fill="none">
    <rect x="24" y="10" width="92" height="140" rx="46" fill="#0082FC"/>
    <path d="M48 54 L92 102 L70 124 L70 36 L92 58 L48 106" stroke="#FFFFFF" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,

  beats: `<svg viewBox="0 0 140 140" xmlns="http://www.w3.org/2000/svg">
    <circle cx="70" cy="70" r="56" fill="#E01F3D"/>
    <circle cx="70" cy="74" r="24" fill="none" stroke="#FFFFFF" stroke-width="13"/>
    <line x1="46" y1="24" x2="46" y2="74" stroke="#FFFFFF" stroke-width="13" stroke-linecap="round"/>
  </svg>`,

  huawei: `<svg viewBox="0 0 180 130" xmlns="http://www.w3.org/2000/svg">
    <g fill="#E60012">
      <ellipse cx="90" cy="54" rx="10" ry="38" transform="rotate(-68 90 98)"/>
      <ellipse cx="90" cy="50" rx="10" ry="42" transform="rotate(-44 90 98)"/>
      <ellipse cx="90" cy="46" rx="10" ry="45" transform="rotate(-22 90 98)"/>
      <ellipse cx="90" cy="44" rx="10" ry="46" transform="rotate(-7 90 98)"/>
      <ellipse cx="90" cy="44" rx="10" ry="46" transform="rotate(7 90 98)"/>
      <ellipse cx="90" cy="46" rx="10" ry="45" transform="rotate(22 90 98)"/>
      <ellipse cx="90" cy="50" rx="10" ry="42" transform="rotate(44 90 98)"/>
      <ellipse cx="90" cy="54" rx="10" ry="38" transform="rotate(68 90 98)"/>
    </g>
  </svg>`,
};

// ---------------------------------------------------------------------------
// 2. Comprehensive Bilingual Global Brand Registry (130+ Iconic Brands)
// ---------------------------------------------------------------------------
export const BRAND_LOGO_REGISTRY: BrandLogoSpec[] = [
  // Automotive
  { slug: 'audi', displayName: 'Audi', color: '000000', aliases: ['audi', 'أودي', 'اودي', 'أودى', 'اودى'], inlineSvg: INLINE_BRAND_SVGS.audi },
  { slug: 'mercedes', displayName: 'Mercedes-Benz', color: '1E293B', aliases: ['mercedes', 'mercedes-benz', 'mercedes benz', 'مرسيدس', 'مرسيدس بنز', 'مارسيدس'], inlineSvg: INLINE_BRAND_SVGS.mercedes },
  { slug: 'bmw', displayName: 'BMW', color: '0066B1', aliases: ['bmw', 'بي ام دبليو', 'بي إم دبليو', 'بي ام', 'بي إم'], inlineSvg: INLINE_BRAND_SVGS.bmw },
  { slug: 'toyota', displayName: 'Toyota', color: 'EB0A1E', aliases: ['toyota', 'تويوتا', 'تيوتا'], inlineSvg: INLINE_BRAND_SVGS.toyota },
  { slug: 'volkswagen', displayName: 'Volkswagen', color: '001E50', aliases: ['volkswagen', 'vw', 'فولكس فاجن', 'فولكس واجن', 'فولكسفاغن', 'فولكس فاغن'], inlineSvg: INLINE_BRAND_SVGS.volkswagen },
  { slug: 'ferrari', displayName: 'Ferrari', color: 'DA291C', aliases: ['ferrari', 'فيراري', 'فراري'] },
  { slug: 'lamborghini', displayName: 'Lamborghini', color: 'DDB321', aliases: ['lamborghini', 'لامبورغيني', 'لامبورجيني', 'لمبرجيني', 'لمبورغيني'] },
  { slug: 'porsche', displayName: 'Porsche', color: 'B12B28', aliases: ['porsche', 'بورش', 'بورشه', 'بوشه'] },
  { slug: 'tesla', displayName: 'Tesla', color: 'CC0000', aliases: ['tesla', 'تسلا', 'تيسلا'], inlineSvg: INLINE_BRAND_SVGS.tesla },
  { slug: 'ford', displayName: 'Ford', color: '003478', aliases: ['ford', 'فورد'] },
  { slug: 'honda', displayName: 'Honda', color: 'E40521', aliases: ['honda', 'هوندا'] },
  { slug: 'hyundai', displayName: 'Hyundai', color: '002C5F', aliases: ['hyundai', 'هيونداي', 'هونداي'] },
  { slug: 'kia', displayName: 'Kia', color: '05141F', aliases: ['kia', 'كيا'] },
  { slug: 'nissan', displayName: 'Nissan', color: 'C3002F', aliases: ['nissan', 'نيسان'] },
  { slug: 'chevrolet', displayName: 'Chevrolet', color: 'CD9834', aliases: ['chevrolet', 'chevy', 'شيفروليه', 'شفروليه', 'شيفروليت', 'شفر'], inlineSvg: INLINE_BRAND_SVGS.chevrolet },
  { slug: 'rollsroyce', displayName: 'Rolls-Royce', color: '680021', aliases: ['rolls royce', 'rolls-royce', 'رولز رويس', 'روز رايز', 'رولزرويس'] },
  { slug: 'bentley', displayName: 'Bentley', color: '000000', aliases: ['bentley', 'بنتلي', 'بنتلى'] },
  { slug: 'jaguar', displayName: 'Jaguar', color: '000000', aliases: ['jaguar', 'جاكوار', 'جاغوار', 'جاجوار'] },
  { slug: 'volvo', displayName: 'Volvo', color: '003057', aliases: ['volvo', 'فولفو'] },
  { slug: 'peugeot', displayName: 'Peugeot', color: '000000', aliases: ['peugeot', 'بيجو'] },
  { slug: 'renault', displayName: 'Renault', color: '000000', aliases: ['renault', 'رينو'], inlineSvg: INLINE_BRAND_SVGS.renault },
  { slug: 'citroen', displayName: 'Citroën', color: '1E293B', aliases: ['citroen', 'citroën', 'سيتروين', 'ستروين'], inlineSvg: INLINE_BRAND_SVGS.citroen },
  { slug: 'mazda', displayName: 'Mazda', color: '101010', aliases: ['mazda', 'مازدا'], inlineSvg: INLINE_BRAND_SVGS.mazda },
  { slug: 'subaru', displayName: 'Subaru', color: '013C74', aliases: ['subaru', 'سوبارو'], inlineSvg: INLINE_BRAND_SVGS.subaru },
  { slug: 'mitsubishi', displayName: 'Mitsubishi', color: 'E60012', aliases: ['mitsubishi', 'ميتسوبيشي', 'متسوبيشي'], inlineSvg: INLINE_BRAND_SVGS.mitsubishi },
  { slug: 'suzuki', displayName: 'Suzuki', color: 'E30613', aliases: ['suzuki', 'سوزوكي'] },
  { slug: 'lexus', displayName: 'Lexus', color: '000000', aliases: ['lexus', 'لكزس', 'ليكزس'] },
  { slug: 'infiniti', displayName: 'Infiniti', color: '000000', aliases: ['infiniti', 'إنفينيتي', 'انفينيتي', 'انفنتي'] },
  { slug: 'jeep', displayName: 'Jeep', color: '000000', aliases: ['jeep', 'جيب'] },
  { slug: 'cadillac', displayName: 'Cadillac', color: '000000', aliases: ['cadillac', 'كاديلاك', 'كادلاك'] },
  { slug: 'maserati', displayName: 'Maserati', color: '0C2340', aliases: ['maserati', 'مازيراتي', 'مازراتي'] },
  { slug: 'bugatti', displayName: 'Bugatti', color: 'BE0030', aliases: ['bugatti', 'بوغاتي', 'بوجاتي'] },
  { slug: 'mclaren', displayName: 'McLaren', color: 'FF8000', aliases: ['mclaren', 'ماكلارين', 'مكلارين'] },
  { slug: 'astonmartin', displayName: 'Aston Martin', color: '006F62', aliases: ['aston martin', 'أستون مارتن', 'استون مارتن'] },
  { slug: 'alfaromeo', displayName: 'Alfa Romeo', color: '981E32', aliases: ['alfa romeo', 'ألفا روميو', 'الفا روميو'] },
  { slug: 'landrover', displayName: 'Land Rover', color: '005A2B', aliases: ['land rover', 'لاند روفر', 'رانج روفر', 'رينج روفر'] },
  { slug: 'mini', displayName: 'MINI', color: '000000', aliases: ['mini cooper', 'ميني كوبر', 'ميني'] },
  { slug: 'fiat', displayName: 'Fiat', color: '941711', aliases: ['fiat', 'فيات'] },
  { slug: 'skoda', displayName: 'Škoda', color: '4BA82E', aliases: ['skoda', 'سكودا', 'شكودا'] },
  { slug: 'opel', displayName: 'Opel', color: '000000', aliases: ['opel', 'أوبل', 'اوبل'] },
  { slug: 'dodge', displayName: 'Dodge', color: 'BA0C2F', aliases: ['dodge', 'دودج'] },
  { slug: 'yamaha', displayName: 'Yamaha', color: '4B1E78', aliases: ['yamaha', 'ياماها'] },
  { slug: 'harleydavidson', displayName: 'Harley-Davidson', color: 'FF6600', aliases: ['harley davidson', 'harley-davidson', 'هارلي ديفيدسون', 'هارلي'] },

  // Technology, Social & Digital
  { slug: 'apple', displayName: 'Apple', color: '000000', aliases: ['apple', 'أبل', 'ابل', 'آبل', 'أبل العالمية'], inlineSvg: INLINE_BRAND_SVGS.apple },
  { slug: 'samsung', displayName: 'Samsung', color: '1428A0', aliases: ['samsung', 'سامسونج', 'سامسونغ'] },
  { slug: 'google', displayName: 'Google', color: '4285F4', aliases: ['google', 'قوقل', 'جوجل', 'غوغل'], inlineSvg: INLINE_BRAND_SVGS.google },
  { slug: 'microsoft', displayName: 'Microsoft', color: '00A4EF', aliases: ['microsoft', 'مايكروسوفت', 'ميكروسوفت'], inlineSvg: INLINE_BRAND_SVGS.microsoft },
  { slug: 'meta', displayName: 'Meta', color: '0467DF', aliases: ['meta', 'ميتا'] },
  { slug: 'facebook', displayName: 'Facebook', color: '0866FF', aliases: ['facebook', 'فيسبوك', 'فيس بوك'] },
  { slug: 'instagram', displayName: 'Instagram', color: 'E4405F', aliases: ['instagram', 'إنستغرام', 'انستغرام', 'إنستقرام', 'انستقرام', 'انستا'], inlineSvg: INLINE_BRAND_SVGS.instagram },
  { slug: 'whatsapp', displayName: 'WhatsApp', color: '25D366', aliases: ['whatsapp', 'واتساب', 'واتس اب', 'واتسآب'], inlineSvg: INLINE_BRAND_SVGS.whatsapp },
  { slug: 'x', displayName: 'X', color: '000000', aliases: ['twitter', 'تويتر', 'إكس', 'منصة إكس', 'منصة اكس'], inlineSvg: INLINE_BRAND_SVGS.x },
  { slug: 'youtube', displayName: 'YouTube', color: 'FF0000', aliases: ['youtube', 'يوتيوب'], inlineSvg: INLINE_BRAND_SVGS.youtube },
  { slug: 'tiktok', displayName: 'TikTok', color: '000000', aliases: ['tiktok', 'تيك توك', 'تيكتوك'] },
  { slug: 'snapchat', displayName: 'Snapchat', color: 'FFFC00', aliases: ['snapchat', 'سناب شات', 'سنابشات', 'سناب'] },
  { slug: 'telegram', displayName: 'Telegram', color: '26A5E4', aliases: ['telegram', 'تيليجرام', 'تليجرام', 'تلغرام', 'تيليغرام'], inlineSvg: INLINE_BRAND_SVGS.telegram },
  { slug: 'linkedin', displayName: 'LinkedIn', color: '0A66C2', aliases: ['linkedin', 'لينكد إن', 'لينكد ان', 'لينكدإن'] },
  { slug: 'discord', displayName: 'Discord', color: '5865F2', aliases: ['discord', 'ديسكورد'] },
  { slug: 'reddit', displayName: 'Reddit', color: 'FF4500', aliases: ['reddit', 'ريديت'] },
  { slug: 'pinterest', displayName: 'Pinterest', color: 'BD081C', aliases: ['pinterest', 'بنترست', 'بينتيريست'] },
  { slug: 'amazon', displayName: 'Amazon', color: 'FF9900', aliases: ['amazon', 'أمازون', 'امازون'], inlineSvg: INLINE_BRAND_SVGS.amazon },
  { slug: 'sony', displayName: 'Sony', color: '000000', aliases: ['sony', 'سوني'] },
  { slug: 'lg', displayName: 'LG', color: 'A50034', aliases: ['lg', 'إل جي', 'ال جي'] },
  { slug: 'intel', displayName: 'Intel', color: '0071C5', aliases: ['intel', 'إنتل', 'انتل'] },
  { slug: 'amd', displayName: 'AMD', color: 'ED1C24', aliases: ['amd', 'إيه إم دي'] },
  { slug: 'nvidia', displayName: 'NVIDIA', color: '76B900', aliases: ['nvidia', 'إنفيديا', 'انفيديا', 'نيفيديا'] },
  { slug: 'hp', displayName: 'HP', color: '0096D6', aliases: ['hp', 'إتش بي', 'اتش بي'] },
  { slug: 'dell', displayName: 'Dell', color: '007DB8', aliases: ['dell', 'ديل'] },
  { slug: 'lenovo', displayName: 'Lenovo', color: 'E2231A', aliases: ['lenovo', 'لينوفو'] },
  { slug: 'huawei', displayName: 'Huawei', color: 'FF0000', aliases: ['huawei', 'هواوي'] },
  { slug: 'xiaomi', displayName: 'Xiaomi', color: 'FF6900', aliases: ['xiaomi', 'شاومي'] },
  { slug: 'nokia', displayName: 'Nokia', color: '124191', aliases: ['nokia', 'نوكيا'] },
  { slug: 'playstation', displayName: 'PlayStation', color: '003791', aliases: ['playstation', 'بلايستيشن', 'بلاي ستيشن'] },
  { slug: 'xbox', displayName: 'Xbox', color: '107C10', aliases: ['xbox', 'إكس بوكس', 'اكس بوكس'] },
  { slug: 'nintendo', displayName: 'Nintendo', color: 'E60012', aliases: ['nintendo', 'نينتندو', 'نتندو'] },
  { slug: 'spotify', displayName: 'Spotify', color: '1DB954', aliases: ['spotify', 'سبوتيفاي'], inlineSvg: INLINE_BRAND_SVGS.spotify },
  { slug: 'netflix', displayName: 'Netflix', color: 'E50914', aliases: ['netflix', 'نتفليكس', 'نيتفلكس', 'نتفلكس'], inlineSvg: INLINE_BRAND_SVGS.netflix },
  { slug: 'uber', displayName: 'Uber', color: '000000', aliases: ['uber', 'أوبر', 'اوبر'] },
  { slug: 'airbnb', displayName: 'Airbnb', color: 'FF5A5F', aliases: ['airbnb', 'إير بي إن بي', 'اير بي ان بي'] },
  { slug: 'paypal', displayName: 'PayPal', color: '00457C', aliases: ['paypal', 'باي بال', 'بايبال'] },
  { slug: 'visa', displayName: 'Visa', color: '1A1F71', aliases: ['visa', 'فيزا'] },
  { slug: 'mastercard', displayName: 'Mastercard', color: 'EB001B', aliases: ['mastercard', 'ماستركارد', 'ماستر كارد'], inlineSvg: INLINE_BRAND_SVGS.mastercard },
  { slug: 'adobe', displayName: 'Adobe', color: 'FF0000', aliases: ['adobe', 'أدوبي', 'ادوبي'] },
  { slug: 'ibm', displayName: 'IBM', color: '052FAD', aliases: ['ibm', 'آي بي إم', 'اي بي ام'] },
  { slug: 'oracle', displayName: 'Oracle', color: 'F80000', aliases: ['oracle', 'أوراكل', 'اوراكل'] },
  { slug: 'cisco', displayName: 'Cisco', color: '1BA0D7', aliases: ['cisco', 'سيسكو'] },
  { slug: 'canon', displayName: 'Canon', color: 'BC0024', aliases: ['canon', 'كانون'] },
  { slug: 'nikon', displayName: 'Nikon', color: 'FFE100', aliases: ['nikon', 'نيكون'] },
  { slug: 'philips', displayName: 'Philips', color: '0B5ED7', aliases: ['philips', 'فيليبس', 'فيلبس'] },
  { slug: 'siemens', displayName: 'Siemens', color: '009999', aliases: ['siemens', 'سيمنز', 'سيمنس'] },
  { slug: 'bosch', displayName: 'Bosch', color: 'EA0016', aliases: ['bosch', 'بوش'] },
  { slug: 'android', displayName: 'Android', color: '3DDC84', aliases: ['android', 'أندرويد', 'اندرويد'] },
  { slug: 'linux', displayName: 'Linux', color: 'FCC624', aliases: ['linux', 'لينكس', 'لينوكس'] },
  { slug: 'github', displayName: 'GitHub', color: '181717', aliases: ['github', 'جيت هاب', 'غيت هاب'] },
  { slug: 'openai', displayName: 'OpenAI', color: '10A37F', aliases: ['openai', 'chatgpt', 'أوبن إيه آي', 'شات جي بي تي'] },
  { slug: 'dropbox', displayName: 'Dropbox', color: '0061FF', aliases: ['dropbox', 'دروب بوكس', 'دروببوكس'] },
  { slug: 'skype', displayName: 'Skype', color: '00AFF0', aliases: ['skype', 'سكايب'] },
  { slug: 'zoom', displayName: 'Zoom', color: '0B5CFF', aliases: ['zoom', 'زووم', 'زوم'] },
  { slug: 'bluetooth', displayName: 'Bluetooth', color: '0082FC', aliases: ['bluetooth', 'بلوتوث', 'البلوتوث'] },

  // Apparel, Sports & Luxury
  { slug: 'nike', displayName: 'Nike', color: '111111', aliases: ['nike', 'نايك', 'نايكي'], inlineSvg: INLINE_BRAND_SVGS.nike },
  { slug: 'adidas', displayName: 'Adidas', color: '000000', aliases: ['adidas', 'أديداس', 'اديداس'], inlineSvg: INLINE_BRAND_SVGS.adidas },
  { slug: 'puma', displayName: 'Puma', color: '000000', aliases: ['puma', 'بوما', 'پوما'] },
  { slug: 'reebok', displayName: 'Reebok', color: 'E41D1B', aliases: ['reebok', 'ريبوك'] },
  { slug: 'underarmour', displayName: 'Under Armour', color: '1D1D1D', aliases: ['under armour', 'أندر آرمر', 'اندر ارمر'] },
  { slug: 'newbalance', displayName: 'New Balance', color: 'CF0A2C', aliases: ['new balance', 'نيو بالانس', 'نيوبالانس'] },
  { slug: 'jordan', displayName: 'Air Jordan', color: '000000', aliases: ['jordan', 'air jordan', 'جوردان', 'إير جوردان', 'جوردن'] },
  { slug: 'lacoste', displayName: 'Lacoste', color: '004526', aliases: ['lacoste', 'لاكوست'] },
  { slug: 'gucci', displayName: 'Gucci', color: '1B1B1B', aliases: ['gucci', 'غوتشي', 'قوتشي', 'جوتشي'] },
  { slug: 'louisvuitton', displayName: 'Louis Vuitton', color: '4A3728', aliases: ['louis vuitton', 'لويس فيتون', 'لوي فيتون'] },
  { slug: 'chanel', displayName: 'Chanel', color: '000000', aliases: ['chanel', 'شانيل'], inlineSvg: INLINE_BRAND_SVGS.chanel },
  { slug: 'dior', displayName: 'Dior', color: '000000', aliases: ['dior', 'ديور', 'كريستيان ديور'] },
  { slug: 'prada', displayName: 'Prada', color: '000000', aliases: ['prada', 'برادا'] },
  { slug: 'rolex', displayName: 'Rolex', color: '006039', aliases: ['rolex', 'رولكس', 'روليكس'], inlineSvg: INLINE_BRAND_SVGS.rolex },
  { slug: 'zara', displayName: 'Zara', color: '000000', aliases: ['zara', 'زارا'] },
  { slug: 'hm', displayName: 'H&M', color: 'E50010', aliases: ['h&m', 'إتش آند إم', 'اتش اند ام'] },
  { slug: 'thenorthface', displayName: 'The North Face', color: '000000', aliases: ['north face', 'the north face', 'نورث فيس', 'ذا نورث فيس'] },
  { slug: 'levis', displayName: "Levi's", color: 'C41230', aliases: ['levis', "levi's", 'ليفايز'] },
  { slug: 'converse', displayName: 'Converse', color: '000000', aliases: ['converse', 'كونفرس'] },
  { slug: 'vans', displayName: 'Vans', color: 'D51920', aliases: ['vans', 'فانز'] },

  // Food & Beverage
  { slug: 'mcdonalds', displayName: "McDonald's", color: 'FFC72C', aliases: ['mcdonalds', "mcdonald's", 'ماكدونالدز', 'ماكدونالدس', 'ماك'], inlineSvg: INLINE_BRAND_SVGS.mcdonalds },
  { slug: 'starbucks', displayName: 'Starbucks', color: '00704A', aliases: ['starbucks', 'ستاربكس', 'ستارباكس'] },
  { slug: 'pepsi', displayName: 'Pepsi', color: '004B93', aliases: ['pepsi', 'بيبسي', 'ببسي'], inlineSvg: INLINE_BRAND_SVGS.pepsi },
  { slug: 'cocacola', displayName: 'Coca-Cola', color: 'F40009', aliases: ['coca cola', 'coca-cola', 'كوكاكولا', 'كوكا كولا'] },
  { slug: 'kfc', displayName: 'KFC', color: 'F40027', aliases: ['kfc', 'كنتاكي', 'دجاج كنتاكي'] },
  { slug: 'burgerking', displayName: 'Burger King', color: 'D62300', aliases: ['burger king', 'برجر كنج', 'برغر كينغ', 'برجر كينج'] },
  { slug: 'subway', displayName: 'Subway', color: '008C15', aliases: ['subway', 'صب واي', 'سب واي'] },
  { slug: 'dominos', displayName: "Domino's", color: '006491', aliases: ['dominos', "domino's", 'دومينوز', 'دومينوز بيتزا'], inlineSvg: INLINE_BRAND_SVGS.dominos },
  { slug: 'pizzahut', displayName: 'Pizza Hut', color: 'EE3124', aliases: ['pizza hut', 'بيتزا هت'] },
  { slug: 'nestle', displayName: 'Nestlé', color: '007CBA', aliases: ['nestle', 'nestlé', 'نستله', 'نيستله'] },
  { slug: 'redbull', displayName: 'Red Bull', color: 'DB0A40', aliases: ['red bull', 'redbull', 'ريد بول', 'ريدبول'] },
  { slug: 'dunkin', displayName: "Dunkin'", color: 'FF671F', aliases: ['dunkin', 'دانكن', 'دانكن دونتس'] },
  { slug: 'wendys', displayName: "Wendy's", color: 'E2203D', aliases: ['wendys', "wendy's", 'وينديز'] },
  { slug: 'tacobell', displayName: 'Taco Bell', color: '702082', aliases: ['taco bell', 'تاكو بيل'] },
  { slug: 'pringles', displayName: 'Pringles', color: 'E31837', aliases: ['pringles', 'برينجلز', 'برنقلز'] },
  { slug: 'nescafe', displayName: 'Nescafé', color: '000000', aliases: ['nescafe', 'نسكافيه'] },

  // Energy, Logistics, Aviation, Retail & Institutions
  { slug: 'shell', displayName: 'Shell', color: 'DD1D21', aliases: ['shell', 'شل', 'شركة شل'], inlineSvg: INLINE_BRAND_SVGS.shell },
  { slug: 'bp', displayName: 'BP', color: '007F00', aliases: ['bp', 'بريتيش بتروليوم', 'بي بي'] },
  { slug: 'fedex', displayName: 'FedEx', color: '4D148C', aliases: ['fedex', 'فيديكس', 'فيدكس'] },
  { slug: 'dhl', displayName: 'DHL', color: 'D40511', aliases: ['dhl', 'دي إتش إل', 'دي اتش ال'] },
  { slug: 'ups', displayName: 'UPS', color: '351C15', aliases: ['ups', 'يو بي إس', 'يو بي اس'] },
  { slug: 'emirates', displayName: 'Emirates', color: 'D71921', aliases: ['emirates', 'طيران الإمارات', 'الإمارات للطيران'] },
  { slug: 'qatarairways', displayName: 'Qatar Airways', color: '5C0632', aliases: ['qatar airways', 'الخطوط القطرية', 'طيران القطرية', 'القطرية'] },
  { slug: 'lufthansa', displayName: 'Lufthansa', color: '05164D', aliases: ['lufthansa', 'لوفتهانزا'] },
  { slug: 'boeing', displayName: 'Boeing', color: '1D439C', aliases: ['boeing', 'بوينغ', 'بوينج'] },
  { slug: 'airbus', displayName: 'Airbus', color: '00205B', aliases: ['airbus', 'إيرباص', 'ايرباص'] },
  { slug: 'ikea', displayName: 'IKEA', color: '0058A3', aliases: ['ikea', 'إيكيا', 'ايكيا'] },
  { slug: 'target', displayName: 'Target', color: 'CC0000', aliases: ['target', 'تارجت', 'تارغت'], inlineSvg: INLINE_BRAND_SVGS.target },
  { slug: 'walmart', displayName: 'Walmart', color: '0071CE', aliases: ['walmart', 'وول مارت', 'وولمارت'] },
  { slug: 'lego', displayName: 'LEGO', color: 'D01012', aliases: ['lego', 'ليجو', 'ليغو'] },
  { slug: 'michelin', displayName: 'Michelin', color: '27509B', aliases: ['michelin', 'ميشلان', 'ميشلين'] },
  { slug: 'caterpillar', displayName: 'Caterpillar', color: 'FFCD11', aliases: ['caterpillar', 'cat', 'كاتربيلر'] },
  { slug: 'nasa', displayName: 'NASA', color: 'E03C31', aliases: ['nasa', 'ناسا', 'وكالة ناسا'] },
  { slug: 'fifa', displayName: 'FIFA', color: '326295', aliases: ['fifa', 'فيفا', 'الفيفا'] },
  { slug: 'olympics', displayName: 'Olympics', color: '0081C8', aliases: ['olympics', 'olympic', 'الأولمبياد', 'الالعاب الاولمبية', 'الألعاب الأولمبية'], inlineSvg: INLINE_BRAND_SVGS.olympics },
  { slug: 'redcross', displayName: 'Red Cross', color: 'DC2626', aliases: ['red cross', 'الصليب الأحمر', 'الصليب الاحمر'], inlineSvg: INLINE_BRAND_SVGS.redcross },
  { slug: 'redcrescent', displayName: 'Red Crescent', color: 'DC2626', aliases: ['red crescent', 'الهلال الأحمر', 'الهلال الاحمر'], inlineSvg: INLINE_BRAND_SVGS.redcrescent },
  { slug: 'wwf', displayName: 'WWF', color: '000000', aliases: ['wwf', 'الصندوق العالمي للطبيعة'] },
  { slug: 'waltdisney', displayName: 'Disney', color: '113CCF', aliases: ['disney', 'ديزني', 'والت ديزني'] },
  { slug: 'nationalgeographic', displayName: 'National Geographic', color: 'FFCC00', aliases: ['national geographic', 'ناشيونال جيوغرافيك', 'ناشونال جيوغرافيك'] },
  { slug: 'bbc', displayName: 'BBC', color: '000000', aliases: ['bbc', 'بي بي سي'] },
  { slug: 'cnn', displayName: 'CNN', color: 'CC0000', aliases: ['cnn', 'سي إن إن', 'سي ان ان'] },
];

// Slugs whose official Simple Icons SVG contains the spelled-out brand name (wordmark spoilers!)
// These must NEVER be auto-loaded from Simple Icons CDN unless a text-free inlineSvg exists.
const WORDMARK_SIMPLE_ICON_SLUGS = new Set<string>([
  'ferrari',
  'lamborghini',
  'porsche',
  'ford',
  'kia',
  'nissan',
  'rollsroyce',
  'volvo',
  'peugeot',
  'jeep',
  'bugatti',
  'astonmartin',
  'alfaromeo',
  'landrover',
  'mini',
  'fiat',
  'dodge',
  'harleydavidson',
  'samsung',
  'sony',
  'lg',
  'intel',
  'amd',
  'hp',
  'dell',
  'lenovo',
  'xiaomi',
  'nokia',
  'nintendo',
  'uber',
  'visa',
  'ibm',
  'oracle',
  'cisco',
  'canon',
  'nikon',
  'philips',
  'siemens',
  'bosch',
  'skype',
  'zoom',
  'puma',
  'newbalance',
  'gucci',
  'louisvuitton',
  'dior',
  'prada',
  'zara',
  'hm',
  'levis',
  'vans',
  'cocacola',
  'kfc',
  'burgerking',
  'subway',
  'pizzahut',
  'nestle',
  'redbull',
  'dunkin',
  'wendys',
  'pringles',
  'nescafe',
  'fedex',
  'dhl',
  'ups',
  'emirates',
  'boeing',
  'airbus',
  'ikea',
  'walmart',
  'lego',
  'michelin',
  'caterpillar',
  'nasa',
  'fifa',
  'waltdisney',
  'bbc',
  'cnn',
]);

// Attach inlineSvg upgrades and explicit symbolOnly metadata
for (const entry of BRAND_LOGO_REGISTRY) {
  if (!entry.inlineSvg && INLINE_BRAND_SVGS[entry.slug]) {
    entry.inlineSvg = INLINE_BRAND_SVGS[entry.slug];
  }
  if (typeof entry.symbolOnly !== 'boolean') {
    entry.symbolOnly = Boolean(entry.inlineSvg) || !WORDMARK_SIMPLE_ICON_SLUGS.has(entry.slug);
  }
}

// ---------------------------------------------------------------------------
// 3. Normalization & Matching Utilities
// ---------------------------------------------------------------------------
function normalizeForMatch(input: string): string {
  return (input || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // Arabic diacritics
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Blocks Pollinations.ai error banners and placeholder URLs from ever appearing in questions.
 */
export function isBlockedImageUrl(url?: string): boolean {
  if (!url) return false;
  const lower = url.trim().toLowerCase();
  if (!lower) return false;
  return (
    lower.includes('pollinations.ai') ||
    lower.includes('image.pollinations') ||
    lower.includes('free limit') ||
    lower.includes('placeholder') ||
    lower.includes('dummyimage.com') ||
    lower === 'null' ||
    lower === 'undefined'
  );
}

export function isValidImageUrl(url?: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed || isBlockedImageUrl(trimmed)) return false;
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('/')
  );
}

export function isValidSvgMarkup(svg?: string): boolean {
  if (!svg) return false;
  const trimmed = svg.trim();
  return trimmed.startsWith('<svg') && trimmed.includes('</svg>');
}

export function svgMarkupToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

export function getSimpleIconsCdnUrl(slug: string, colorHex?: string): string {
  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug) return '';
  return colorHex
    ? `https://cdn.simpleicons.org/${cleanSlug}/${colorHex.replace('#', '')}`
    : `https://cdn.simpleicons.org/${cleanSlug}`;
}

export function getSimpleIconsMirrorUrl(slug: string): string {
  const cleanSlug = slug.trim().toLowerCase();
  if (!cleanSlug) return '';
  return `https://unpkg.com/simple-icons@latest/icons/${cleanSlug}.svg`;
}

/**
 * Detects whether a category is the "Global Logos & Brands" category.
 */
export function isLogoOrBrandCategory(category?: Pick<Category, 'id' | 'name' | 'description' | 'group'>): boolean {
  if (!category) return false;
  const haystack = `${category.id || ''} ${category.name || ''} ${category.description || ''} ${category.group || ''}`;
  return /شعارات|الشعارات|العلامات التجارية|علامات تجارية|براند|براندات|ماركات|الماركات|logos?|brands?/i.test(
    haystack
  );
}

/**
 * Detects whether a category requires every playable question to carry a valid visual (logo or image).
 */
export function isVisualRequiredCategory(
  category?: Pick<Category, 'id' | 'name' | 'description' | 'group' | 'imageMode' | 'imagesEnabled'>
): boolean {
  if (!category) return false;
  if (isLogoOrBrandCategory(category)) return true;
  if (category.imageMode === true) return true;
  const haystack = `${category.name || ''} ${category.description || ''}`;
  return /أسئلة مصوّرة|أسئلة مصورة|صور وشعارات|تعرّف على الصورة|تعرف على الصورة/i.test(haystack);
}

/**
 * Matches a brand from an answer string (and optionally question hint/text) against our registry.
 */
export function matchBrandSpecFromText(answer: string, fallbackText = ''): BrandLogoSpec | null {
  const normAnswer = normalizeForMatch(answer);
  const normFull = normalizeForMatch(`${answer} ${fallbackText}`);

  if (!normAnswer && !normFull) return null;

  // Pass 1: Exact or strong substring match inside the answer (longest alias wins)
  let bestSpec: BrandLogoSpec | null = null;
  let bestScore = 0;

  for (const spec of BRAND_LOGO_REGISTRY) {
    for (const rawAlias of spec.aliases) {
      const alias = normalizeForMatch(rawAlias);
      if (!alias || alias.length < 2) continue;

      if (normAnswer === alias) {
        return spec; // Immediate exact match
      }

      // Word-boundary-safe check inside answer
      const paddedAnswer = ` ${normAnswer} `;
      const paddedAlias = ` ${alias} `;
      if (paddedAnswer.includes(paddedAlias)) {
        const score = 100 + alias.length;
        if (score > bestScore) {
          bestScore = score;
          bestSpec = spec;
        }
      } else if (alias.length >= 4 && normAnswer.includes(alias)) {
        const score = 60 + alias.length;
        if (score > bestScore) {
          bestScore = score;
          bestSpec = spec;
        }
      }
    }
  }

  if (bestSpec) return bestSpec;

  // Pass 2: Descriptive clue matching from legacy text hints (e.g. "أربع حلقات متداخلة" -> Audi)
  const clueRules: Array<{ pattern: RegExp; slug: string }> = [
    { pattern: /أربع حلقات|اربع حلقات|4 حلقات/i, slug: 'audi' },
    { pattern: /نجمة ثلاثية|ثلاث شعب|ثلاثية الأضلاع/i, slug: 'mercedes' },
    { pattern: /تفاحة مقضومة|تفاحه مقضومه/i, slug: 'apple' },
    { pattern: /علامة صح|سويش|سووش/i, slug: 'nike' },
    { pattern: /ثلاثة خطوط|ثلاث خطوط|ثلاث شرائط/i, slug: 'adidas' },
    { pattern: /حرف m ذهبي|قوسين ذهبيين|القوسان الذهبيان/i, slug: 'mcdonalds' },
    { pattern: /صدفة صفراء|محارة صفراء|صدفه/i, slug: 'shell' },
    { pattern: /تاج ذهبي|تاج خماسي/i, slug: 'rolex' },
    { pattern: /دائرتين متداخلتين|دائرتان متداخلتان|دائرة حمراء وبرتقالية/i, slug: 'mastercard' },
    { pattern: /خمس حلقات|5 حلقات/i, slug: 'olympics' },
    { pattern: /ثلاث معينات|ثلاث ماسات|ثلاثة معينات/i, slug: 'mitsubishi' },
    { pattern: /حورية بحر|حورية البحر/i, slug: 'starbucks' },
    { pattern: /حصان أسود واثب|الحصان الواثب|حصان جامح/i, slug: 'ferrari' },
    { pattern: /ثور ذهبي|ثور هائج/i, slug: 'lamborghini' },
    { pattern: /سهم مبتسم|ابتسامة برتقالية|سهم من a إلى z/i, slug: 'amazon' },
    { pattern: /شبح أبيض|الشبح الأبيض/i, slug: 'snapchat' },
    { pattern: /تمساح أخضر|تمساح اخضر/i, slug: 'lacoste' },
    { pattern: /فهد واثب|نمر واثب|بوما/i, slug: 'puma' },
    { pattern: /دب باندا|الباندا/i, slug: 'wwf' },
    { pattern: /سهم مخفي|السهم المخفي/i, slug: 'fedex' },
    { pattern: /أربع مربعات ملونة|أربعة مربعات|نافذة من أربعة/i, slug: 'microsoft' },
  ];

  for (const rule of clueRules) {
    if (rule.pattern.test(fallbackText) || rule.pattern.test(normFull)) {
      const found = BRAND_LOGO_REGISTRY.find((b) => b.slug === rule.slug);
      if (found) return found;
    }
  }

  return null;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strips parenthetical visual descriptions AND any accidental brand-name mentions
 * that would spoil logo questions once the symbol-only SVG/image is shown.
 * Example: "لمن ينسب هذا الشعار؟ (أربع حلقات متداخلة)" -> "لمن ينسب هذا الشعار؟"
 */
export function cleanLogoQuestionText(
  rawText: string,
  hasVisual: boolean,
  answer = '',
  matchedSpec?: BrandLogoSpec | null
): { text: string; cleaned: boolean } {
  const original = (rawText || '').trim();
  if (!hasVisual || !original) {
    return { text: original, cleaned: false };
  }

  // Only strip parenthetical hints on logo/brand identification prompts
  const isLogoPrompt = /شعار|الشعار|علامة|العلامة|براند|ماركة|logo|brand/i.test(original);
  if (!isLogoPrompt) {
    return { text: original, cleaned: false };
  }

  // Remove parenthetical descriptions like "(أربع حلقات متداخلة)" or "[نجمة ثلاثية]"
  let cleaned = original
    .replace(/\s*[\(\[（][^()\[\]（）]{2,90}[\)\]）]\s*/g, ' ')
    .replace(/\s*[:\-–—]\s*(أربع حلقات|نجمة ثلاثية|تفاحة مقضومة|ثلاث خطوط|قوسين|صدفة|تاج|دائرتين|تمساح|حصان|ثور|شبح|حرفان متداخلان|حرفين متداخلين)[^؟?]*([؟?]?)/gi, '$2');

  // Redact any accidental mention of the brand's own English or Arabic name in the prompt
  const spoilerTerms = new Set<string>();
  if (answer.trim().length >= 3) spoilerTerms.add(answer.trim());
  if (matchedSpec) {
    if (matchedSpec.displayName.length >= 3) spoilerTerms.add(matchedSpec.displayName);
    for (const alias of matchedSpec.aliases) {
      if (alias.trim().length >= 3) spoilerTerms.add(alias.trim());
    }
  }
  for (const term of spoilerTerms) {
    const rx = new RegExp(`(^|[\\s«"'(\\[\\-])${escapeRegExp(term)}(?=$|[\\s»"')\\]؟?!،.])`, 'gi');
    cleaned = cleaned.replace(rx, '$1');
  }

  cleaned = cleaned
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([؟?!،.])/g, '$1')
    .trim();

  // Ensure question mark stays intact if original had one
  if ((original.includes('؟') || original.includes('?')) && !cleaned.endsWith('؟') && !cleaned.endsWith('?')) {
    cleaned = `${cleaned.replace(/[:\-–—.،]+$/, '').trim()}؟`;
  }

  // Safety guard: never leave an empty or overly short prompt
  if (cleaned.length < 10) {
    cleaned = 'لمن ينسب هذا الشعار؟';
  }

  return {
    text: cleaned,
    cleaned: cleaned !== original,
  };
}

/**
 * Resolves the complete visual presentation for any question (both pre-stored and dynamically hydrated).
 * - Text questions NEVER receive random/auto-generated images (and Pollinations URLs are strictly blocked).
 * - Logo/Brand questions strictly enforce Symbol-Only emblems without spelled-out brand name text.
 */
export function resolveQuestionVisual(
  question: Pick<Question, 'text' | 'answer' | 'imageUrl' | 'logoSvg' | 'brandSlug'>,
  category?: Pick<Category, 'id' | 'name' | 'description' | 'group' | 'imageMode' | 'imagesEnabled'>
): ResolvedQuestionVisual {
  const isLogoCat = isLogoOrBrandCategory(category);
  const isVisualReq = isVisualRequiredCategory(category);

  const explicitImageUrl = isValidImageUrl(question.imageUrl) ? question.imageUrl!.trim() : '';
  const explicitSvg = isValidSvgMarkup(question.logoSvg) ? question.logoSvg!.trim() : '';

  // For standard text categories, do NOT auto-match brand logos or attach default images.
  // Only render a visual if an explicit non-blocked image/SVG was manually attached.
  if (!isLogoCat && !isVisualReq) {
    const hasExplicitVisual = Boolean(explicitImageUrl || explicitSvg);
    return {
      isLogoCategory: false,
      isVisualRequired: false,
      hasVisual: hasExplicitVisual,
      preferInlineSvg: Boolean(explicitSvg) && !explicitImageUrl,
      cropBottomWordmark: false,
      primaryImageUrl: explicitImageUrl || (explicitSvg ? svgMarkupToDataUrl(explicitSvg) : ''),
      secondaryImageUrl: '',
      inlineSvg: explicitSvg,
      brandSlug: '',
      displayText: question.text,
      cleanedSpoiler: false,
    };
  }

  const matchedSpec =
    (question.brandSlug
      ? BRAND_LOGO_REGISTRY.find((b) => b.slug === question.brandSlug) || null
      : null) || matchBrandSpecFromText(question.answer || '', question.text || '');

  const isSymbolOnlyMatch = Boolean(matchedSpec && matchedSpec.symbolOnly !== false);
  const isAdminDataUpload = explicitImageUrl.startsWith('data:image/');
  const isExternalSimpleIcon =
    explicitImageUrl.includes('cdn.simpleicons.org') || explicitImageUrl.includes('simple-icons');

  // If a matched brand has a pure symbol-only inline SVG (e.g., Chanel, Rolex, Audi, BMW, Apple...),
  // ALWAYS prefer it over legacy external raster URLs that often contain the brand name printed underneath!
  const inlineSvg = explicitSvg || matchedSpec?.inlineSvg || '';
  const symbolCdnUrl = isSymbolOnlyMatch && matchedSpec ? getSimpleIconsCdnUrl(matchedSpec.slug, matchedSpec.color) : '';
  const symbolMirrorUrl = isSymbolOnlyMatch && matchedSpec ? getSimpleIconsMirrorUrl(matchedSpec.slug) : '';

  // Reject any stored Simple Icons URL if that slug is a known wordmark spoiler
  const isStoredWordmarkSimpleIcon =
    isExternalSimpleIcon &&
    Boolean(matchedSpec && matchedSpec.symbolOnly === false && !matchedSpec.inlineSvg);

  const safeExplicitImageUrl = isStoredWordmarkSimpleIcon ? '' : explicitImageUrl;

  let primaryImageUrl = '';
  let secondaryImageUrl = '';
  let preferInlineSvg = false;

  if (isLogoCat && inlineSvg && !isAdminDataUpload) {
    // Pure symbol-only vector emblem takes top priority (zero brand-name spoiler!)
    preferInlineSvg = true;
    primaryImageUrl = svgMarkupToDataUrl(inlineSvg);
    secondaryImageUrl = symbolCdnUrl || symbolMirrorUrl;
  } else if (isLogoCat && symbolCdnUrl && !isAdminDataUpload) {
    // Pure symbol-only Simple Icons SVG overrides legacy external raster logos that may carry text underneath
    primaryImageUrl = symbolCdnUrl;
    secondaryImageUrl = symbolMirrorUrl;
  } else {
    primaryImageUrl =
      safeExplicitImageUrl ||
      symbolCdnUrl ||
      (inlineSvg ? svgMarkupToDataUrl(inlineSvg) : '');
    secondaryImageUrl = symbolMirrorUrl;
    preferInlineSvg = Boolean(inlineSvg) && !isAdminDataUpload && !safeExplicitImageUrl;
  }

  const hasVisual = Boolean(primaryImageUrl || inlineSvg);

  // If a logo question falls back to an uncatalogued external raster image (non-SVG),
  // apply a gentle top-focused crop so bottom brand-name wordmarks are hidden from contestants.
  const isRasterLogoFallback =
    isLogoCat &&
    hasVisual &&
    !preferInlineSvg &&
    Boolean(primaryImageUrl) &&
    !primaryImageUrl.startsWith('data:image/svg+xml') &&
    !primaryImageUrl.includes('cdn.simpleicons.org') &&
    !primaryImageUrl.includes('simple-icons') &&
    !/\.svg(\?|$)/i.test(primaryImageUrl);

  const { text: displayText, cleaned: cleanedSpoiler } = isLogoCat
    ? cleanLogoQuestionText(question.text, hasVisual, question.answer || '', matchedSpec)
    : { text: question.text, cleaned: false };

  return {
    isLogoCategory: isLogoCat,
    isVisualRequired: isVisualReq,
    hasVisual,
    preferInlineSvg,
    cropBottomWordmark: isRasterLogoFallback,
    primaryImageUrl,
    secondaryImageUrl,
    inlineSvg,
    brandSlug: question.brandSlug || (isSymbolOnlyMatch ? matchedSpec?.slug || '' : ''),
    displayText,
    cleanedSpoiler,
  };
}

/**
 * Checks whether a question passes the visual validation gate required by the draw engine.
 */
export function hasValidQuestionVisual(
  question: Question,
  category?: Pick<Category, 'id' | 'name' | 'description' | 'group' | 'imageMode' | 'imagesEnabled'>
): boolean {
  if (!isVisualRequiredCategory(category)) return true;
  const resolved = resolveQuestionVisual(question, category);
  return resolved.hasVisual;
}

/**
 * Computes hydrated visual fields for persisting to Firestore (used by Admin auto-repair tool
 * and live runtime hydration). Replaces wordmark/spoiler URLs with pure symbol-only SVGs.
 */
export function buildHydratedLogoPatch(
  question: Question,
  category?: Pick<Category, 'id' | 'name' | 'description' | 'group' | 'imageMode' | 'imagesEnabled'>
): {
  changed: boolean;
  patch: Partial<Question>;
  resolved: ResolvedQuestionVisual;
} {
  const resolved = resolveQuestionVisual(question, category);
  const patch: Partial<Question> = {};
  let changed = false;

  const currentUrl = (question.imageUrl || '').trim();
  const isAdminDataUpload = currentUrl.startsWith('data:image/');

  // Strip blocked Pollinations URLs anywhere
  if (currentUrl && isBlockedImageUrl(currentUrl)) {
    patch.imageUrl = resolved.primaryImageUrl || '';
    changed = true;
  }

  // Upgrade legacy external raster/wordmark URLs on logo questions to our clean symbol-only icon
  if (
    resolved.isLogoCategory &&
    resolved.primaryImageUrl &&
    !isAdminDataUpload &&
    currentUrl !== resolved.primaryImageUrl
  ) {
    patch.imageUrl = resolved.primaryImageUrl;
    changed = true;
  }

  if (!isValidSvgMarkup(question.logoSvg) && resolved.inlineSvg) {
    patch.logoSvg = resolved.inlineSvg;
    changed = true;
  }

  if (!question.brandSlug && resolved.brandSlug) {
    patch.brandSlug = resolved.brandSlug;
    changed = true;
  }

  if (resolved.cleanedSpoiler && resolved.displayText !== question.text) {
    patch.text = resolved.displayText;
    changed = true;
  }

  if (question._needsVisualPersist) {
    if (resolved.primaryImageUrl) patch.imageUrl = patch.imageUrl ?? (resolved.primaryImageUrl || currentUrl);
    if (resolved.inlineSvg) patch.logoSvg = question.logoSvg || resolved.inlineSvg;
    if (resolved.brandSlug) patch.brandSlug = question.brandSlug || resolved.brandSlug;
    patch.text = resolved.displayText || question.text;
    changed = true;
  }

  return { changed, patch, resolved };
}

/**
 * Non-destructive runtime hydration for all questions in a category (instant UI fix
 * for existing Firestore logo questions even before admin saves them).
 */
export function hydrateCategoryQuestionsInMemory(category: Category): Category {
  if (!isLogoOrBrandCategory(category)) return category;
  const questions = (category.questions || []).map((q) => {
    const { changed, patch } = buildHydratedLogoPatch(q, category);
    if (!changed) return q;
    return {
      ...q,
      ...patch,
      _needsVisualPersist: true,
    };
  });
  return {
    ...category,
    questions,
  };
}
