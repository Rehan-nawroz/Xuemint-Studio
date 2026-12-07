import type { Composition } from './manifest.js';

/**
 * Three motion graphics a new workspace starts with. They are the agent's worked examples:
 * copy one, change the words and the numbers, and the manifest records what it became.
 */
export type StarterScene = {
  file: string;
  composition: Composition;
  code: string;
};

const TITLE = `import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

/**
 * A title card. The mark scales in on a spring, the rule wipes across underneath it, and the
 * subtitle follows. Everything is driven by the frame number, so it is the same every render.
 */
export type TitleProps = {
  title: string;
  subtitle: string;
  accent: string;
};

export const TitleScene: React.FC<Partial<TitleProps>> = ({
  title = 'Xuemint Studio',
  subtitle = 'A real video editor with an AI agent at its core',
  accent = '#D6336C',
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const rise = spring({ frame: frame, fps: fps, config: { damping: 200 }, durationInFrames: 40 });
  const rule = interpolate(frame, [18, 52], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const sub = interpolate(frame, [38, 66], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const out = interpolate(frame, [durationInFrames - 18, durationInFrames - 2], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill style={{ backgroundColor: '#0B0B12', justifyContent: 'center', alignItems: 'center' }}>
      <AbsoluteFill
        style={{
          opacity: 0.65,
          background: 'radial-gradient(58% 58% at 50% 32%, ' + accent + '33 0%, transparent 100%)',
        }}
      />
      <div style={{ opacity: out, textAlign: 'center', padding: '0 120px' }}>
        <div
          style={{
            fontFamily: 'Arial, Helvetica, sans-serif',
            fontSize: 118,
            fontWeight: 700,
            letterSpacing: -2,
            color: '#FFFFFF',
            transform: 'scale(' + (0.94 + rise * 0.06) + ')',
            opacity: rise,
          }}
        >
          {title}
        </div>
        <div
          style={{
            height: 6,
            width: 520 * rule,
            backgroundColor: accent,
            borderRadius: 3,
            margin: '34px auto',
          }}
        />
        <div
          style={{
            fontFamily: 'Arial, Helvetica, sans-serif',
            fontSize: 40,
            fontWeight: 400,
            letterSpacing: 1.5,
            color: '#B9BAC6',
            opacity: sub,
            transform: 'translateY(' + (1 - sub) * 18 + 'px)',
          }}
        >
          {subtitle}
        </div>
      </div>
    </AbsoluteFill>
  );
};
`;

const LOWER_THIRD = `import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

/**
 * A lower third, meant to sit over footage. The bar slides in from the left, the accent block
 * wipes in behind it, and the whole thing leaves again before the shot ends.
 */
export type LowerThirdProps = {
  name: string;
  role: string;
  accent: string;
};

export const LowerThirdScene: React.FC<Partial<LowerThirdProps>> = ({
  name = 'Rehan',
  role = 'Building an agent that edits film',
  accent = '#D6336C',
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();

  const enter = spring({ frame: frame - 8, fps: fps, config: { damping: 26, stiffness: 140 } });
  const leave = interpolate(frame, [durationInFrames - 16, durationInFrames - 4], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const slide = (1 - enter) * -520 * leave;

  return (
    <AbsoluteFill style={{ justifyContent: 'flex-end', alignItems: 'flex-start', padding: 90 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'stretch',
          transform: 'translateX(' + slide + 'px)',
          opacity: leave,
        }}
      >
        <div style={{ width: 14, backgroundColor: accent }} />
        <div style={{ backgroundColor: 'rgba(11, 11, 18, 0.88)', padding: '28px 46px' }}>
          <div
            style={{
              fontFamily: 'Arial, Helvetica, sans-serif',
              fontSize: 58,
              fontWeight: 700,
              color: '#FFFFFF',
              lineHeight: 1.1,
            }}
          >
            {name}
          </div>
          <div
            style={{
              fontFamily: 'Arial, Helvetica, sans-serif',
              fontSize: 30,
              fontWeight: 400,
              color: '#B9BAC6',
              marginTop: 10,
              letterSpacing: 0.6,
            }}
          >
            {role}
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
`;

const KINETIC_TEXT = `import React from 'react';
import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';

/**
 * Words that land one at a time. Each word owns a slice of the timeline and springs up into
 * place, which is the cheapest way to make plain text feel like motion graphics.
 */
export type KineticTextProps = {
  words: string[];
  accent: string;
};

export const KineticTextScene: React.FC<Partial<KineticTextProps>> = ({
  words = ['Type', 'a', 'sentence.', 'Watch', 'the', 'timeline', 'build', 'itself.'],
  accent = '#D6336C',
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const list = words && words.length > 0 ? words : ['Xuemint'];
  const pace = Math.max(4, Math.floor((durationInFrames - 30) / list.length));

  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#0B0B12',
        justifyContent: 'center',
        alignItems: 'center',
        padding: '0 110px',
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 26, maxWidth: 1500 }}>
        {list.map((word, index) => {
          const start = 6 + index * pace;
          const land = spring({ frame: frame - start, fps: fps, config: { damping: 18, stiffness: 130 } });
          const dim = interpolate(frame, [start, start + 8], [0.35, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
          });
          return (
            <span
              key={word + '-' + index}
              style={{
                fontFamily: 'Arial, Helvetica, sans-serif',
                fontSize: 104,
                fontWeight: 700,
                color: index === list.length - 1 ? accent : '#FFFFFF',
                opacity: land * dim,
                transform: 'translateY(' + (1 - land) * 46 + 'px) scale(' + (0.88 + land * 0.12) + ')',
              }}
            >
              {word}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
`;

export const STARTER_SCENES: readonly StarterScene[] = [
  {
    file: 'scenes/Title.tsx',
    composition: {
      id: 'title',
      src: 'scenes/Title.tsx',
      export: 'TitleScene',
      width: 1920,
      height: 1080,
      fps: 30,
      durationInFrames: 150,
      props: {
        title: 'Xuemint Studio',
        subtitle: 'A real video editor with an AI agent at its core',
        accent: '#D6336C',
      },
    },
    code: TITLE,
  },
  {
    file: 'scenes/LowerThird.tsx',
    composition: {
      id: 'lower-third',
      src: 'scenes/LowerThird.tsx',
      export: 'LowerThirdScene',
      width: 1920,
      height: 1080,
      fps: 30,
      durationInFrames: 120,
      props: {
        name: 'Rehan',
        role: 'Building an agent that edits film',
        accent: '#D6336C',
      },
    },
    code: LOWER_THIRD,
  },
  {
    file: 'scenes/KineticText.tsx',
    composition: {
      id: 'kinetic-text',
      src: 'scenes/KineticText.tsx',
      export: 'KineticTextScene',
      width: 1920,
      height: 1080,
      fps: 30,
      durationInFrames: 165,
      props: {
        words: ['Type', 'a', 'sentence.', 'Watch', 'the', 'timeline', 'build', 'itself.'],
        accent: '#D6336C',
      },
    },
    code: KINETIC_TEXT,
  },
];