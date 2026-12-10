/** The sprite identity: the glass orb is the mark now, not the old reel. */
export const BRAND = {
  /** The orb's body, sampled from the existing brand rose. */
  raspberry: '#D6336C',
  raspberryLight: '#F06A9B',
  raspberryDeep: '#8A1D45',
  raspberryPale: '#FFE3EC',
  /** The room behind the glass. Dark enough for the rim to glow. */
  ink: '#12060B',
  /** The visor the pill eyes sit in. */
  visor: '#2A0613',
  onRaspberry: '#FFFFFF',
} as const;

/** Props shared by every MarbleSprite instance in the product. */
export const BRAND_SPRITE = {
  background: BRAND.ink,
  spriteColor: BRAND.raspberry,
  face: 'eyes' as const,
  scale: 128,
  frost: 5,
  follow: 'off' as const,
  reach: 0,
  lean: 0,
  blink: 4,
  float: 6,
  advanced: {
    visorColor: BRAND.visor,
    eyeColor: BRAND.onRaspberry,
    sheen: 45,
    restX: 0,
    restY: 2,
    roll: 0,
  },
} as const;
