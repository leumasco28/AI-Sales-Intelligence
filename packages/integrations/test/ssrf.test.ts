import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkIp,
  checkIpv4,
  checkIpv6,
  parseIpv4,
  parseIpv6,
  validateRedirect,
  validateResolvedAddresses,
  validateUrl,
} from '../src/web/ssrf.js';

/** Batería de seguridad SSRF: cada caso prohibido debe bloquearse. */

const BLOCKED_IPV4 = [
  '127.0.0.1', '127.1.2.3', '10.0.0.1', '10.255.255.255', '192.168.1.1', '172.16.0.1', '172.31.255.255',
  '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '192.0.2.10', '198.18.0.1',
  '203.0.113.5', '240.0.0.1',
];
const PUBLIC_IPV4 = ['8.8.8.8', '1.1.1.1', '93.184.216.34', '172.15.0.1', '172.32.0.1', '100.63.255.255'];

const BLOCKED_IPV6 = [
  '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1',
  '::ffff:169.254.169.254', '::127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::1', '2001:db8::1',
];
const PUBLIC_IPV6 = ['2606:4700:4700::1111', '2001:4860:4860::8888', '::ffff:8.8.8.8'];

test('IPv4: se bloquean privadas, loopback, link-local, CGNAT y reservadas', () => {
  for (const ip of BLOCKED_IPV4) assert.equal(checkIpv4(ip).blocked, true, `${ip} debía bloquearse`);
  for (const ip of PUBLIC_IPV4) assert.equal(checkIpv4(ip).blocked, false, `${ip} es pública`);
  assert.deepEqual(checkIpv4('999.1.1.1').blocked, true, 'IPv4 inválida se bloquea');
  assert.equal(parseIpv4('256.0.0.1'), null);
});

test('IPv6: se bloquean loopback, ULA, link-local, multicast y documentación', () => {
  for (const ip of BLOCKED_IPV6) assert.equal(checkIpv6(ip).blocked, true, `${ip} debía bloquearse: ${JSON.stringify(checkIpv6(ip))}`);
  for (const ip of PUBLIC_IPV6) assert.equal(checkIpv6(ip).blocked, false, `${ip} es pública`);
});

test('IPv4 mapeada en IPv6 se evalúa por su IPv4 embebida', () => {
  assert.equal(checkIp('::ffff:192.168.0.10').blocked, true);
  assert.equal(checkIp('::ffff:8.8.8.8').blocked, false);
  assert.equal(checkIp('::ffff:8.8.8.8').blocked, false, 'una mapeada pública no se bloquea por ser IPv6');
  // Nunca se trata como "IPv6 pública" solo por tener dos puntos.
  assert.equal(checkIp('::ffff:127.0.0.1').blocked, true);
});

test('parseIpv6 expande :: y la IPv4 final', () => {
  assert.deepEqual(parseIpv6('::1'), [0, 0, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual(parseIpv6('2001:db8::1'), [0x2001, 0x0db8, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual(parseIpv6('::ffff:8.8.8.8'), [0, 0, 0, 0, 0, 0xffff, 0x0808, 0x0808]);
  assert.equal(parseIpv6('::1::2'), null);
  assert.deepEqual(parseIpv6('fe80::1%eth0'), parseIpv6('fe80::1'), 'la zona no cambia la dirección');
});

test('URL: se permiten solo http(s) sin credenciales ni puertos raros', () => {
  assert.equal(validateUrl('https://empresa.example/contacto').ok, true);
  assert.equal(validateUrl('http://empresa.example').ok, true);
  for (const bad of ['file:///etc/passwd', 'ftp://empresa.example', 'javascript:alert(1)', 'data:text/html,x']) {
    const result = validateUrl(bad);
    assert.equal(result.ok, false, bad);
    assert.equal(result.reason, 'BLOCKED_SCHEME', bad);
  }
  assert.equal(validateUrl('https://user:pass@empresa.example').reason, 'BLOCKED_CREDENTIALS');
  assert.equal(validateUrl('http://empresa.example:6379').reason, 'BLOCKED_PORT');
  assert.equal(validateUrl('https://empresa.example:8443').reason, 'BLOCKED_PORT');
  assert.equal(validateUrl('https://empresa.example:443').ok, true);
});

test('URL: se rechazan hosts locales por nombre y por IP literal', () => {
  for (const host of ['localhost', 'app.localhost', 'servidor.local', 'metadata.google.internal', 'x.internal']) {
    const result = validateUrl(`http://${host}/`);
    assert.equal(result.ok, false, host);
    assert.ok(['BLOCKED_HOSTNAME', 'BLOCKED_PRIVATE_IP'].includes(result.reason ?? ''), host);
  }
  for (const ip of ['127.0.0.1', '10.0.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0']) {
    assert.equal(validateUrl(`http://${ip}/`).reason, 'BLOCKED_PRIVATE_IP', ip);
  }
  assert.equal(validateUrl('http://[::1]/').reason, 'BLOCKED_PRIVATE_IP');
  assert.equal(validateUrl('http://[::ffff:127.0.0.1]/').reason, 'BLOCKED_PRIVATE_IP');
  assert.equal(validateUrl('http://[fd00::1]/').reason, 'BLOCKED_PRIVATE_IP');
});

test('URL: se normaliza para comparar', () => {
  assert.equal(validateUrl('HTTPS://Empresa.example:443').normalized, 'https://empresa.example');
  assert.equal(validateUrl('https://empresa.example/a?b=1').normalized, 'https://empresa.example/a?b=1');
});

test('DNS: basta una dirección privada para bloquear (rebinding)', () => {
  assert.equal(validateResolvedAddresses(['93.184.216.34']).ok, true);
  assert.equal(validateResolvedAddresses(['93.184.216.34', '10.0.0.5']).ok, false);
  assert.equal(validateResolvedAddresses(['2606:4700::1111', 'fe80::1']).ok, false);
  assert.equal(validateResolvedAddresses([]).ok, false, 'sin direcciones no se conecta');
  assert.equal(validateResolvedAddresses(['8.8.8.8']).allowedIp, '8.8.8.8', 'fija la IP elegida');
});

test('redirecciones: se revalida cada destino y no se baja a http', () => {
  assert.equal(validateRedirect('https://empresa.example', 'https://otra.example/a').ok, true);
  assert.equal(validateRedirect('https://empresa.example', 'http://otra.example/a').reason, 'BLOCKED_REDIRECT');
  assert.equal(validateRedirect('https://empresa.example', 'http://127.0.0.1/').ok, false);
  assert.equal(validateRedirect('https://empresa.example', 'file:///etc/passwd').reason, 'BLOCKED_SCHEME');
  assert.equal(validateRedirect('https://empresa.example', 'http://169.254.169.254/latest/meta-data').reason, 'BLOCKED_PRIVATE_IP');
});
