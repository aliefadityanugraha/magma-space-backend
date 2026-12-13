import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  sanitizeText,
  registerProfileSchema,
  sessionVerifySchema,
  upsertLocationSchema,
  getLocationsQuerySchema,
  publicZonesQuerySchema,
  markSafeSchema,
  getMeetingPointsQuerySchema,
  upsertMeetingPointSchema
} from '../../src/schemas/evacuationSchema.js';

describe('sanitizeText', () => {
  it('menghapus tag HTML dan merapikan spasi di awal/akhir', () => {
    assert.equal(sanitizeText('  <b>Andi</b> <script>alert(1)</script>  '), 'Andi alert(1)');
  });

  it('mengembalikan string kosong untuk input bukan string', () => {
    assert.equal(sanitizeText(null), '');
    assert.equal(sanitizeText(undefined), '');
    assert.equal(sanitizeText(12345), '');
    assert.equal(sanitizeText({}), '');
  });

  it('mempertahankan plain text tanpa modifikasi selain trim', () => {
    assert.equal(
      sanitizeText('  Membutuhkan evakuasi lansia di RT 03  '),
      'Membutuhkan evakuasi lansia di RT 03'
    );
  });
});

describe('JSON Schemas', () => {
  it('registerProfileSchema mewajibkan displayName dan membatasi role ke citizen/volunteer', () => {
    assert.deepEqual(registerProfileSchema.body.required, ['displayName']);
    assert.equal(registerProfileSchema.body.properties.displayName.minLength, 2);
    assert.equal(registerProfileSchema.body.properties.displayName.maxLength, 60);
    assert.deepEqual(registerProfileSchema.body.properties.role.enum, ['citizen', 'volunteer']);
    assert.equal(registerProfileSchema.body.properties.role.default, 'citizen');
  });

  it('sessionVerifySchema menerima objek body kosong', () => {
    assert.equal(sessionVerifySchema.body.type, 'object');
    assert.equal(sessionVerifySchema.body.additionalProperties, false);
  });

  it('upsertLocationSchema mewajibkan consentGiven=true dan rentang koordinat/akurasi valid', () => {
    const props = upsertLocationSchema.body.properties;
    assert.deepEqual(upsertLocationSchema.body.required, [
      'consentGiven',
      'lat',
      'lng',
      'accuracy',
      'status'
    ]);
    assert.equal(props.consentGiven.const, true);
    assert.equal(props.lat.minimum, -90);
    assert.equal(props.lat.maximum, 90);
    assert.equal(props.lng.minimum, -180);
    assert.equal(props.lng.maximum, 180);
    assert.equal(props.accuracy.minimum, 0.5);
    assert.equal(props.accuracy.maximum, 5000);
    assert.deepEqual(props.status.enum, ['SOS', 'EVACUATING', 'SHARING']);
    assert.equal(props.note.maxLength, 140);
    assert.equal(props.zoneKey.default, 'umum');
  });

  it('getLocationsQuerySchema menetapkan default scope=family dan format circleCode', () => {
    const props = getLocationsQuerySchema.querystring.properties;
    assert.deepEqual(props.scope.enum, ['family', 'responders']);
    assert.equal(props.scope.default, 'family');
    assert.equal(props.circleCode.minLength, 6);
    assert.equal(props.circleCode.maxLength, 16);
  });

  it('publicZonesQuerySchema dan markSafeSchema memiliki batas panjang yang valid', () => {
    assert.equal(publicZonesQuerySchema.querystring.properties.zoneKey.maxLength, 64);
    assert.equal(markSafeSchema.body.properties.reason.maxLength, 64);
  });

  it('meeting point schemas memvalidasi status kapasitas dan koordinat', () => {
    assert.deepEqual(getMeetingPointsQuerySchema.querystring.properties.status.enum, [
      'AVAILABLE',
      'LIMITED',
      'FULL'
    ]);
    assert.deepEqual(upsertMeetingPointSchema.body.required, [
      'name',
      'lat',
      'lng',
      'capacityStatus'
    ]);
    assert.equal(upsertMeetingPointSchema.body.properties.name.minLength, 3);
    assert.equal(upsertMeetingPointSchema.body.properties.name.maxLength, 100);
    assert.equal(upsertMeetingPointSchema.body.properties.notes.maxLength, 200);
  });
});
