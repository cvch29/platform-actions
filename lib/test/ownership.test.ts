import { describe, expect, it } from 'vitest';

import { domainOf, ownershipOf, prefixOf } from '../src/ownership.js';

describe('ownership', () => {
  it('dominio por prefijo', () => {
    expect(domainOf('ms-products')).toBe('backend-ms');
    expect(domainOf('mic-pagos')).toBe('backend-ms');
    expect(domainOf('ncd-mic-pagos')).toBe('backend-ms');
    expect(domainOf('ncd-pagos')).toBe('');
    expect(domainOf('fn-cierre')).toBe('backend-fun');
    expect(domainOf('app-cash-ios')).toBe('mobile');
    expect(domainOf('mobile-chaos-sdk')).toBe('');
    expect(prefixOf('mobile')).toBe('app-');
    expect(prefixOf('backend-fun')).toBe('fun-');
    expect(domainOf('iac-network')).toBe('infra');
    expect(prefixOf('nada')).toBe('');
  });
  it('squad o team', () => {
    const squad = ownershipOf('app-cash-ios', {
      cp_vertical: 'tribu-canales-digitales',
      cp_squad: 'cash',
      cp_technology: 'ios',
    });
    expect(squad).toMatchObject({ vertical: 'tribu-canales-digitales', grupo: 'cash', grupoTipo: 'squad', error: '' });
    expect(squad.dominio).toBe('mobile');
    expect(ownershipOf('api-x', { cp_vertical: 'coe-cloud', cp_team: 'apificacion' }).grupoTipo).toBe('team');
  });
  it('errores', () => {
    expect(ownershipOf('ms-x', { cp_vertical: 'coe-cloud', cp_squad: 'a', cp_team: 'b' }).error).toMatch(/excluyentes/);
    expect(ownershipOf('ms-x', { cp_vertical: 'coe-cloud' }).vertical).toBe('');
    expect(ownershipOf('ms-x', { unidad: 'canales', equipo: 'squad-test' }).error).not.toBe('');
  });
});
