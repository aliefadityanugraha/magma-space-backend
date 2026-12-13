export function sanitizeText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/<[^>]*>/g, '').trim();
}

export const registerProfileSchema = {
  body: {
    type: 'object',
    required: ['displayName'],
    additionalProperties: false,
    properties: {
      displayName: {
        type: 'string',
        minLength: 2,
        maxLength: 60
      },
      role: {
        type: 'string',
        enum: ['citizen', 'volunteer'],
        default: 'citizen'
      }
    }
  }
};

export const sessionVerifySchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {}
  }
};

export const upsertLocationSchema = {
  body: {
    type: 'object',
    required: ['consentGiven', 'lat', 'lng', 'accuracy', 'status'],
    additionalProperties: false,
    properties: {
      consentGiven: {
        type: 'boolean',
        const: true
      },
      lat: {
        type: 'number',
        minimum: -90,
        maximum: 90
      },
      lng: {
        type: 'number',
        minimum: -180,
        maximum: 180
      },
      accuracy: {
        type: 'number',
        minimum: 0.5,
        maximum: 5000
      },
      status: {
        type: 'string',
        enum: ['SOS', 'EVACUATING', 'SHARING']
      },
      note: {
        type: 'string',
        maxLength: 140
      },
      zoneKey: {
        type: 'string',
        maxLength: 64,
        pattern: '^[a-zA-Z0-9-]+$',
        default: 'umum'
      }
    }
  }
};

export const getLocationsQuerySchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      scope: {
        type: 'string',
        enum: ['family', 'responders'],
        default: 'family'
      },
      circleCode: {
        type: 'string',
        minLength: 6,
        maxLength: 16,
        pattern: '^[a-zA-Z0-9]+$'
      }
    }
  }
};

export const publicZonesQuerySchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      zoneKey: {
        type: 'string',
        maxLength: 64,
        pattern: '^[a-zA-Z0-9-]+$'
      }
    }
  }
};

export const markSafeSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      reason: {
        type: 'string',
        maxLength: 64
      }
    }
  }
};

export const getMeetingPointsQuerySchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      status: {
        type: 'string',
        enum: ['AVAILABLE', 'LIMITED', 'FULL']
      },
      includeMagmaEstimate: {
        type: 'boolean',
        default: true
      },
      sourceType: {
        type: 'string',
        enum: ['VOLUNTEER_VERIFIED', 'MAGMA_SAFE_RADIUS_ESTIMATE']
      }
    }
  }
};

export const syncHazardsContextSchema = {
  body: {
    type: 'object',
    required: ['hazards'],
    additionalProperties: false,
    properties: {
      hazards: {
        type: 'array',
        maxItems: 150,
        items: {
          type: 'object',
          required: ['id', 'name', 'lat', 'lng', 'level'],
          additionalProperties: false,
          properties: {
            id: { type: 'string', minLength: 1, maxLength: 64 },
            name: { type: 'string', minLength: 1, maxLength: 100 },
            lat: { type: 'number', minimum: -90, maximum: 90 },
            lng: { type: 'number', minimum: -180, maximum: 180 },
            level: { type: 'integer', minimum: 1, maximum: 4 },
            radiusKm: { type: 'number', minimum: 0.5, maximum: 50 },
            updatedAt: { type: 'number' }
          }
        }
      }
    }
  }
};

const circleCodeProperty = {
  type: 'string',
  minLength: 6,
  maxLength: 16,
  pattern: '^[a-zA-Z0-9]+$'
};

export const createFamilyCircleSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {}
  }
};

export const familyCircleCodeSchema = {
  body: {
    type: 'object',
    required: ['circleCode'],
    additionalProperties: false,
    properties: {
      circleCode: circleCodeProperty
    }
  }
};

export const upsertMeetingPointSchema = {
  body: {
    type: 'object',
    required: ['name', 'lat', 'lng', 'capacityStatus'],
    additionalProperties: false,
    properties: {
      name: {
        type: 'string',
        minLength: 3,
        maxLength: 100
      },
      lat: {
        type: 'number',
        minimum: -90,
        maximum: 90
      },
      lng: {
        type: 'number',
        minimum: -180,
        maximum: 180
      },
      capacityStatus: {
        type: 'string',
        enum: ['AVAILABLE', 'LIMITED', 'FULL']
      },
      notes: {
        type: 'string',
        maxLength: 200
      }
    }
  }
};
