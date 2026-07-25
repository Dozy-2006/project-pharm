import { Pill, Syringe, Droplets, FlaskConical, SprayCan, Package, Wind, Baby, Sparkles } from 'lucide-react'

/**
 * Deterministic product visual for medicines without photos.
 * - Colour: stable hue derived from the medicine name hash.
 * - Icon + label: inferred from the dosage form in the name.
 * Same medicine always renders the same tile, across all pages.
 */

const FORMS = [
  { re: /tablet|tab\b|\bdt\b/i,            label: 'Tablet',     icon: Pill },
  { re: /capsule|\bcap\b/i,                label: 'Capsule',    icon: Pill },
  { re: /syrup|suspension|solution|elixir|tonic/i, label: 'Syrup', icon: FlaskConical },
  { re: /injection|\binj\b|vial|ampoule/i, label: 'Injection',  icon: Syringe },
  { re: /drops?\b/i,                       label: 'Drops',      icon: Droplets },
  { re: /cream|ointment|gel\b|lotion/i,    label: 'Topical',    icon: Sparkles },
  { re: /spray/i,                          label: 'Spray',      icon: SprayCan },
  { re: /inhaler|respule|rotacap/i,        label: 'Inhaler',    icon: Wind },
  { re: /powder|sachet|granule/i,          label: 'Powder',     icon: Package },
  { re: /drop|baby|infant|kid/i,           label: 'Paediatric', icon: Baby },
]

export function detectForm(name = '') {
  for (const f of FORMS) if (f.re.test(name)) return f
  return { label: 'Medicine', icon: Pill }
}

function hueFrom(str = '') {
  let h = 0
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0
  return h % 360
}

// Restrict to pleasant pharma-friendly hue bands (avoid muddy yellows/browns)
const HUE_BANDS = [[150, 175], [185, 215], [220, 250], [260, 285], [330, 350], [10, 25]]
function pleasantHue(name) {
  const raw = hueFrom(name)
  const band = HUE_BANDS[raw % HUE_BANDS.length]
  return band[0] + (raw % (band[1] - band[0]))
}

export default function MedicineVisual({ name, size = 'card', className = '' }) {
  const form = detectForm(name)
  const Icon = form.icon
  const hue = pleasantHue(name || 'medicine')
  const initials = (name || 'Rx')
    .split(/\s+/).filter(w => /^[A-Za-z]/.test(w)).slice(0, 2)
    .map(w => w[0].toUpperCase()).join('')

  const cfg = {
    card: { icon: 30, chip: 9,  initials: 34 },
    hero: { icon: 64, chip: 11, initials: 88 },
    mini: { icon: 20, chip: 0,  initials: 22 },
  }[size] || { icon: 30, chip: 9, initials: 34 }

  return (
    <div
      className={`relative w-full h-full flex items-center justify-center overflow-hidden ${className}`}
      style={{
        background: `linear-gradient(135deg, hsl(${hue}, 65%, 95%) 0%, hsl(${hue}, 55%, 88%) 55%, hsl(${(hue + 25) % 360}, 50%, 84%) 100%)`,
      }}
    >
      {/* Watermark initials */}
      <span
        aria-hidden
        style={{
          position: 'absolute',
          fontSize: cfg.initials,
          fontWeight: 800,
          letterSpacing: '-0.03em',
          color: `hsl(${hue}, 45%, 78%)`,
          userSelect: 'none',
          transform: 'rotate(-8deg)',
        }}
      >
        {initials}
      </span>
      {/* Soft circles */}
      <span aria-hidden style={{
        position: 'absolute', top: -18, right: -18, width: 70, height: 70, borderRadius: '50%',
        background: `hsl(${hue}, 55%, 90%)`, opacity: 0.8,
      }} />
      <span aria-hidden style={{
        position: 'absolute', bottom: -24, left: -14, width: 90, height: 90, borderRadius: '50%',
        background: `hsl(${(hue + 25) % 360}, 50%, 90%)`, opacity: 0.7,
      }} />
      {/* Form icon */}
      <span
        className="relative flex items-center justify-center rounded-2xl"
        style={{
          width: cfg.icon * 1.9, height: cfg.icon * 1.9,
          background: 'rgba(255,255,255,0.75)',
          backdropFilter: 'blur(4px)',
          boxShadow: `0 6px 18px hsla(${hue}, 50%, 50%, 0.22)`,
        }}
      >
        <Icon size={cfg.icon} style={{ color: `hsl(${hue}, 55%, 42%)` }} strokeWidth={1.8} />
      </span>
      {/* Form chip */}
      {cfg.chip > 0 && (
        <span
          className="absolute bottom-2 left-1/2 -translate-x-1/2 font-bold uppercase tracking-wider rounded-full px-2.5 py-0.5"
          style={{
            fontSize: cfg.chip,
            background: 'rgba(255,255,255,0.85)',
            color: `hsl(${hue}, 55%, 38%)`,
          }}
        >
          {form.label}
        </span>
      )}
    </div>
  )
}
