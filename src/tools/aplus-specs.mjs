import { z } from 'zod/v4';
import { DomainError, STOP_WORDS, characterCount, words } from '../lib/common.mjs';

const MODULE_SPECS = {
  standard_company_logo: { desktop: [600, 180] },
  standard_image_header: { desktop: [970, 600] },
  standard_single_side_image: { desktop: [300, 300] },
  standard_four_image_text: { desktop: [220, 220] },
  standard_comparison_chart: { desktop: [150, 300] },
  premium_full_image: { desktop: [1464, 600], mobile: [600, 450] },
};

const pixel = z.int().min(1).max(100_000);
const image = z.strictObject({
  width: pixel,
  height: pixel,
  altText: z.string().max(10_000).optional(),
});

export const aplusSchema = z.strictObject({
  modules: z.array(z.strictObject({
    type: z.enum(Object.keys(MODULE_SPECS)),
    desktop: image,
    mobile: image.optional(),
  })).max(50).default([]).describe('A+ module images, including a separate mobile asset for premium full image.'),
  mainImage: image.extend({
    whiteBackground: z.boolean(),
  }).optional().describe('Main image dimensions, alt text and merchant-confirmed white background flag.'),
});

function altTextChecks(check, field, altText) {
  const text = altText ?? '';
  const tokens = words(text).filter(token => !STOP_WORDS.has(token));
  const counts = new Map();
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
  const hasStuffing = tokens.length >= 3 && (
    Array.from(counts.values()).some(count => count >= 3 && count * 3 >= tokens.length)
    || (tokens.length >= 6 && counts.size * 2 <= tokens.length)
  );
  const chars = characterCount(text);
  check(field, 'ALT_TEXT_LENGTH', chars <= 100, chars, { max: 100 }, 'Write descriptive alt text in 100 characters or fewer.');
  check(field, 'ALT_TEXT_STUFFING', !hasStuffing, hasStuffing, false, 'Replace repeated search terms with a natural description of the image.');
}

export function validateAplusListingSpecs({ modules = [], mainImage }) {
  if (modules.length === 0 && !mainImage) {
    throw new DomainError('INVALID_INPUT', 'Provide an A+ module or a main image to check.');
  }
  const checks = [];
  const remediations = [];
  function check(field, code, passed, actual, expected, guidance, required = true) {
    checks.push({ field, code, passed, actual, expected, required });
    if (!passed) remediations.push({ field, code, required, guidance });
  }

  for (const [index, module] of modules.entries()) {
    const dimensions = MODULE_SPECS[module.type];
    for (const [viewport, asset] of [['desktop', module.desktop], ['mobile', module.mobile]]) {
      const field = `modules[${index}].${viewport}`;
      const spec = dimensions[viewport];
      if (spec) {
        const [width, height] = spec;
        const actual = asset ? { width: asset.width, height: asset.height } : null;
        check(field, 'MODULE_DIMENSIONS', asset?.width === width && asset.height === height,
          actual, { width, height }, `Provide a ${width} × ${height} px ${viewport} image.`);
      } else if (asset) {
        check(field, 'MODULE_VIEWPORT', false, 'mobile', 'desktop', 'Supply this module with its desktop image only.');
      }
      if (asset) altTextChecks(check, field, asset.altText);
    }
  }

  let mainImageStatus = null;
  if (mainImage) {
    const { width, height, whiteBackground, altText } = mainImage;
    const longEdge = Math.max(width, height);
    const shortEdge = Math.min(width, height);
    mainImageStatus = { zoomEligible: longEdge >= 1_000, optimalResolution: longEdge >= 1_600 };
    check('mainImage', 'MAIN_IMAGE_ZOOM', mainImageStatus.zoomEligible, longEdge, { min: 1_000 }, 'Use at least 1,000 px on the longest side.');
    check('mainImage', 'MAIN_IMAGE_OPTIMAL_RESOLUTION', mainImageStatus.optimalResolution, longEdge, { min: 1_600 }, 'Use at least 1,600 px on the longest side for the optimal zoom target.', false);
    check('mainImage', 'MAIN_IMAGE_WHITE_BACKGROUND', whiteBackground, whiteBackground, true, 'Use a pure white background and confirm the flag after inspecting the image.');
    check('mainImage', 'MAIN_IMAGE_ASPECT_RATIO', longEdge <= shortEdge * 2, { width, height }, { maxLongToShort: 2 },
      'Use a square canvas or keep the longest side within twice the shortest side.');
    altTextChecks(check, 'mainImage', altText);
  }

  return {
    passed: checks.every(check => !check.required || check.passed),
    mainImage: mainImageStatus,
    checks,
    remediations,
  };
}
