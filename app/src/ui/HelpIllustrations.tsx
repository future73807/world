/**
 * Hand-crafted storybook SVG illustrations for the Help Book (I).
 * Warm watercolor tones, clear silhouette storytelling, and zero clutter.
 */

export function WorldBiomePlate() {
  return (
    <svg className="book-plate" viewBox="0 0 460 226" role="img" aria-label="多生态浮雾群岛插画">
      <defs>
        <linearGradient id="hbSky1" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#9cd7f5" />
          <stop offset="56%" stopColor="#daf2fc" />
          <stop offset="100%" stopColor="#fbf4e2" />
        </linearGradient>
        <linearGradient id="hbSea1" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#77d1db" />
          <stop offset="100%" stopColor="#3c9cb8" />
        </linearGradient>
        <linearGradient id="hbSnow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="55%" stopColor="#dcecf6" />
          <stop offset="100%" stopColor="#8ca5b5" />
        </linearGradient>
        <linearGradient id="hbVolc" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#5e4b49" />
          <stop offset="100%" stopColor="#3c3435" />
        </linearGradient>
        <linearGradient id="hbMeadow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#9ed27a" />
          <stop offset="100%" stopColor="#5d9c5e" />
        </linearGradient>
        <linearGradient id="hbSand" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f5dfb0" />
          <stop offset="100%" stopColor="#dfb672" />
        </linearGradient>
      </defs>

      <rect width="460" height="226" fill="url(#hbSky1)" />

      {/* Warm sun and marshmallow clouds */}
      <circle cx="378" cy="46" r="24" fill="#fff5cc" />
      <circle cx="378" cy="46" r="38" fill="#fff5cc" opacity="0.28" />
      <g fill="#ffffff" opacity="0.92">
        <path d="M52 54c-12 0-18-10-12-18 4-6 12-7 18-6 4-11 16-16 26-10 8-8 24-6 28 6 11 0 18 10 14 20-3 6-10 8-18 8z" />
        <path d="M242 42c-9 0-14-7-10-14 3-5 10-6 15-5 4-9 14-12 22-8 7-6 19-4 22 5 9 1 14 9 10 16-3 4-8 6-14 6z" opacity="0.82" />
      </g>

      {/* Distant snow mountains (left) & glowing volcano (right) */}
      <path d="M18 156 L82 64 L144 156 Z" fill="url(#hbSnow)" />
      <path d="M82 64 L64 98 L78 92 L92 102 L106 90 Z" fill="#ffffff" />
      <path d="M104 156 L152 84 L208 156 Z" fill="#7da09b" />
      <path d="M152 84 L138 110 L152 104 L166 112 Z" fill="#f3f9fc" />

      {/* Volcano cone + lava glow */}
      <path d="M312 156 L360 78 L378 78 L428 156 Z" fill="url(#hbVolc)" />
      <ellipse cx="369" cy="79" rx="10" ry="3.5" fill="#ff7438" />
      <path d="M364 78 C362 66 374 62 370 50 C376 58 386 64 378 78 Z" fill="#ffb06a" opacity="0.52" />

      {/* Ocean band with flowing wave lines */}
      <rect x="0" y="156" width="460" height="70" fill="url(#hbSea1)" />
      <g stroke="#ffffff" strokeOpacity="0.5" strokeWidth="1.5" strokeLinecap="round" fill="none">
        <path d="M18 182 q16-5 32 0 t32 0" />
        <path d="M108 202 q18-6 36 0 t36 0" />
        <path d="M294 190 q16-5 32 0 t32 0" />
        <path d="M358 210 q14-4 28 0 t28 0" />
      </g>

      {/* Main lush island + inland lake + desert dune + sandy beach */}
      <path d="M38 162 C68 118 134 102 212 114 C272 122 318 132 362 162 Z" fill="url(#hbMeadow)" />
      {/* Desert dune patch on the east */}
      <path d="M280 156 C306 130 344 128 384 158 Z" fill="url(#hbSand)" />
      {/* Inland turquoise lake */}
      <ellipse cx="192" cy="144" rx="34" ry="8" fill="#6ad2de" stroke="#e4f5d6" strokeWidth="1.4" />
      {/* Beach curve */}
      <path d="M148 160 C196 150 258 150 314 162 L298 171 C246 164 198 164 162 170 Z" fill="#f6e9c4" />

      {/* Pines & broadleaf forest */}
      <g fill="#366c52">
        <path d="M98 106 l10 26 h-20 Z" />
        <path d="M98 94 l8 18 h-16 Z" />
        <path d="M118 112 l9 24 h-18 Z" />
        <path d="M78 118 l8 20 h-16 Z" />
      </g>
      <g>
        <rect x="242" y="130" width="4" height="14" rx="2" fill="#7c563a" />
        <circle cx="244" cy="124" r="11" fill="#5da65e" />
        <circle cx="250" cy="128" r="8" fill="#7bc06d" />
      </g>

      {/* Blue slime on the shore with its soft grounding shadow */}
      <ellipse cx="222" cy="162" rx="13" ry="3.8" fill="#20545e" opacity="0.34" />
      <path d="M210 161 C210 149 216 143 222 143 C228 143 234 149 234 161 Z" fill="#5ad2e6" />
      <ellipse cx="217" cy="150" rx="3.4" ry="2" fill="#ffffff" opacity="0.65" />
      <circle cx="219" cy="154" r="1.8" fill="#174a57" />
      <circle cx="226" cy="154" r="1.8" fill="#174a57" />

      {/* Subtle compass mark */}
      <g transform="translate(36 34)" stroke="#5b7f8a" strokeWidth="1.1" fill="none" opacity="0.65">
        <circle r="12" />
        <path d="M0 -16V16M-16 0H16" />
        <path d="M0 -16 3.5 -3.5 0 0 -3.5 -3.5 Z" fill="#5b7f8a" stroke="none" />
      </g>
    </svg>
  );
}

export function DivingSeabedPlate() {
  return (
    <svg className="book-plate" viewBox="0 0 460 226" role="img" aria-label="深海潜水与海底珊瑚世界插画">
      <defs>
        <linearGradient id="hbDepth" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#6cd6e4" />
          <stop offset="32%" stopColor="#2ca2c0" />
          <stop offset="100%" stopColor="#145a79" />
        </linearGradient>
        <linearGradient id="hbRay" x1="0" y1="0" x2="0.2" y2="1">
          <stop offset="0%" stopColor="#d6fbff" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#7de3f0" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="hbFloor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#92b6ab" />
          <stop offset="100%" stopColor="#4f7474" />
        </linearGradient>
      </defs>

      <rect width="460" height="226" fill="url(#hbDepth)" />

      {/* Shimmering ocean surface & underwater sunbeams */}
      <path d="M0 24 Q58 14 115 24 T230 24 T345 24 T460 24 L460 0 L0 0 Z" fill="#c7f4fa" opacity="0.72" />
      <polygon points="74,24 128,24 176,204 94,204" fill="url(#hbRay)" />
      <polygon points="222,22 288,22 332,206 244,206" fill="url(#hbRay)" />
      <polygon points="344,24 390,24 432,190 368,190" fill="url(#hbRay)" />

      {/* Sunken stone arch on the right seabed */}
      <path
        d="M312 198 C312 132 340 108 370 108 C400 108 424 134 424 198 L402 198 C402 150 388 130 370 130 C352 130 336 150 336 198 Z"
        fill="#396c7d"
        stroke="#6298a7"
        strokeWidth="1.2"
      />

      {/* Sculpted seabed */}
      <path d="M0 182 C74 166 156 196 242 180 C326 164 394 188 460 176 L460 226 L0 226 Z" fill="url(#hbFloor)" />

      {/* Kelp ribbons */}
      <g fill="none" stroke="#2d8e75" strokeWidth="6" strokeLinecap="round">
        <path d="M44 196 C32 162 54 134 42 104" />
        <path d="M64 198 C76 166 54 138 68 112" stroke="#3aa585" strokeWidth="5" />
        <path d="M276 186 C264 156 286 130 274 106" stroke="#3aa585" strokeWidth="5" />
      </g>

      {/* Corals, glowing crystals & starfish */}
      <g>
        <path d="M110 192 L110 162 M110 176 L96 160 M110 172 L124 156 M102 168 L94 176" stroke="#f47d78" strokeWidth="6" strokeLinecap="round" />
        <ellipse cx="152" cy="192" rx="16" ry="10" fill="#f3a86b" />
        <path d="M142 190 Q152 184 162 190" stroke="#ffe1bc" strokeWidth="1.6" fill="none" />
        {/* Glowing seabed crystal */}
        <polygon points="246,192 254,158 264,192" fill="#7df2ff" opacity="0.92" />
        <polygon points="236,194 242,172 250,194" fill="#b4fbff" opacity="0.82" />
        {/* Starfish */}
        <path d="M204 195 l4 8 9 1 -7 6 2 9 -8-4 -8 4 2-9 -7-6 9-1 Z" fill="#ff9e66" />
      </g>

      {/* Diving blue slime + rising bubbles */}
      <g transform="translate(182 102) rotate(12)">
        <path d="M-18 14 C-18 -2 -10 -12 0 -12 C10 -12 18 -2 18 14 Z" fill="#6be2f4" />
        <ellipse cx="-6" cy="-3" rx="4.5" ry="2.6" fill="#ffffff" opacity="0.7" />
        <circle cx="-4" cy="3" r="2.2" fill="#124a58" />
        <circle cx="6" cy="3" r="2.2" fill="#124a58" />
      </g>

      {/* Rising bubbles */}
      <g fill="#e4fcff" fillOpacity="0.48" stroke="#ffffff" strokeWidth="1.2">
        <circle cx="176" cy="78" r="4.5" />
        <circle cx="166" cy="60" r="6.5" />
        <circle cx="182" cy="44" r="3.5" />
        <circle cx="172" cy="30" r="5" />
      </g>

      {/* Key hint badge inside illustration */}
      <g transform="translate(18 14)">
        <rect width="124" height="24" rx="12" fill="rgba(255,255,255,0.85)" />
        <text x="62" y="16" textAnchor="middle" fontSize="11" fontWeight="700" fill="#175262">
          按住 左Ctrl 下潜
        </text>
      </g>
    </svg>
  );
}

export function CreationWishPlate() {
  return (
    <svg className="book-plate" viewBox="0 0 460 226" role="img" aria-label="海面许愿与分层造物插画">
      <defs>
        <linearGradient id="hbCreateSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#bce2f7" />
          <stop offset="100%" stopColor="#f8f2e4" />
        </linearGradient>
        <linearGradient id="hbCreateSea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#79d2de" />
          <stop offset="100%" stopColor="#429db8" />
        </linearGradient>
        <radialGradient id="hbGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="60%" stopColor="#94ecff" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#94ecff" stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect width="460" height="226" fill="url(#hbCreateSky)" />
      <rect y="148" width="460" height="78" fill="url(#hbCreateSea)" />

      {/* Glow aura behind newly rising island */}
      <circle cx="242" cy="122" r="88" fill="url(#hbGlow)" />

      {/* Dashed water selection grid */}
      <polygon
        points="116,174 236,144 358,174 236,204"
        fill="rgba(255,255,255,0.16)"
        stroke="#ffffff"
        strokeWidth="2"
        strokeDasharray="6 5"
      />

      {/* Rising island terrain */}
      <path d="M148 168 C166 132 204 114 244 114 C284 114 316 134 334 168 Z" fill="#7fc172" />
      <path d="M168 168 C196 156 286 156 318 168 L302 175 C256 168 214 168 180 174 Z" fill="#f5e7bf" />

      {/* Custom built lighthouse rising at the crest */}
      <g transform="translate(230 56)">
        <polygon points="4,64 10,16 24,16 30,64" fill="#fffaf0" stroke="#7d6e55" strokeWidth="1.2" />
        <rect x="8" y="30" width="18" height="9" fill="#e16a56" />
        <rect x="6" y="47" width="22" height="9" fill="#e16a56" />
        <rect x="8" y="10" width="18" height="8" rx="2" fill="#ffe799" stroke="#7d6e55" strokeWidth="1.2" />
        <polygon points="6,10 17,0 28,10" fill="#d95c48" />
        {/* Light rays */}
        <polygon points="26,14 96,-4 96,30" fill="#fff3b8" opacity="0.45" />
      </g>

      {/* Pine & blossom trees */}
      <circle cx="192" cy="126" r="14" fill="#f4adc2" />
      <rect x="190" y="138" width="4" height="12" fill="#79543c" />
      <path d="M292 118 l11 26 h-22 Z" fill="#3f7c58" />

      {/* Floating 3-layer tags */}
      <g fontSize="11" fontWeight="700" fill="#1a5060">
        <rect x="18" y="20" width="96" height="24" rx="12" fill="rgba(255,255,255,0.9)" />
        <text x="66" y="36" textAnchor="middle">1 · 地貌雕塑</text>

        <rect x="18" y="52" width="96" height="24" rx="12" fill="rgba(255,255,255,0.9)" />
        <text x="66" y="68" textAnchor="middle">2 · 生态配景</text>

        <rect x="18" y="84" width="112" height="24" rx="12" fill="rgba(255,255,255,0.9)" />
        <text x="74" y="100" textAnchor="middle">3 · 内置 3D 现造</text>
      </g>

      {/* Sparkles */}
      <g fill="#ffffff">
        <path d="M352 54 l3 7 7 3 -7 3 -3 7 -3-7 -7-3 7-3 Z" />
        <path d="M156 68 l2 5 5 2 -5 2 -2 5 -2-5 -5-2 5-2 Z" opacity="0.85" />
      </g>
    </svg>
  );
}

export function DayNightCyclePlate() {
  return (
    <svg className="book-plate" viewBox="0 0 460 172" role="img" aria-label="昼夜交替与星空天穹插画">
      <defs>
        <linearGradient id="hbSplitSky" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#ffd7a8" />
          <stop offset="35%" stopColor="#8ed3f8" />
          <stop offset="68%" stopColor="#f39c72" />
          <stop offset="100%" stopColor="#1b2d56" />
        </linearGradient>
      </defs>

      <rect width="460" height="172" fill="url(#hbSplitSky)" />

      {/* Orbital arc */}
      <path d="M32 134 A206 112 0 0 1 428 134" fill="none" stroke="#ffffff" strokeOpacity="0.45" strokeWidth="1.5" strokeDasharray="5 5" />

      {/* Morning sun, noon sun, sunset glow, crescent moon & stars */}
      <circle cx="88" cy="76" r="14" fill="#ffe9b0" />
      <circle cx="182" cy="40" r="17" fill="#fff9d6" />
      <circle cx="294" cy="64" r="15" fill="#ffb169" />

      {/* Crescent moon */}
      <path d="M394 48 A14 14 0 1 0 412 66 A11 11 0 1 1 394 48 Z" fill="#eef6ff" />
      <g fill="#ffffff" opacity="0.9">
        <circle cx="356" cy="30" r="1.6" />
        <circle cx="378" cy="22" r="2" />
        <circle cx="426" cy="34" r="1.8" />
        <circle cx="438" cy="62" r="1.5" />
        <circle cx="368" cy="68" r="1.4" />
      </g>

      {/* Island silhouette along bottom */}
      <path d="M0 142 Q76 114 150 132 T310 128 T460 138 L460 172 L0 172 Z" fill="#2c5968" opacity="0.52" />
      <path d="M0 150 Q110 134 224 148 T460 146 L460 172 L0 172 Z" fill="#1e4454" opacity="0.65" />

      <g fontSize="11" fontWeight="600" fill="#ffffff">
        <text x="72" y="162" textAnchor="middle">晨曦</text>
        <text x="182" y="162" textAnchor="middle">晴昼</text>
        <text x="294" y="162" textAnchor="middle">落日</text>
        <text x="400" y="162" textAnchor="middle">星夜</text>
      </g>
    </svg>
  );
}
