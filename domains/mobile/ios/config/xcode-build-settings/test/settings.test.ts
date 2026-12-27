import { describe, expect, it } from 'vitest';

import { parseShowBuildSettings, selectTarget } from '../src/settings.js';

const out = `Command line invocation:
    /usr/bin/xcodebuild -showBuildSettings -json
[
  { "target": "Pods-App", "action": "build", "buildSettings": { "PRODUCT_TYPE": "com.apple.product-type.framework", "TARGET_NAME": "Pods-App" } },
  { "target": "App", "action": "build", "buildSettings": { "PRODUCT_TYPE": "com.apple.product-type.application", "TARGET_NAME": "App", "MARKETING_VERSION": "2.1.0" } }
]
`;

describe('build settings', () => {
  it('ignora el texto antes del JSON y elige el target de aplicación', () => {
    const e = parseShowBuildSettings(out);
    expect(selectTarget(e, '').target).toBe('App');
    expect(selectTarget(e, '').buildSettings.MARKETING_VERSION).toBe('2.1.0');
  });
  it('respeta el target pedido y falla si no existe', () => {
    const e = parseShowBuildSettings(out);
    expect(selectTarget(e, 'Pods-App').target).toBe('Pods-App');
    expect(() => selectTarget(e, 'Otro')).toThrow(/no está en el scheme/);
  });
  it('falla sin JSON', () => {
    expect(() => parseShowBuildSettings('error: scheme not found')).toThrow();
  });
});
