/**
 * Game BGM Track Data: Signal Hold Delay (遅延発生・信号待ちの焦燥)
 * Exported by: J-Fusion & Train BGM Studio Ver.0.19
 * Settings: 116 BPM | Synth: ON | LEAD: MUTE | Loop: full (16 bars)
 *
 * [ブラウザゲームでの使い方]
 *   <script defer src="game-bgm-engine.js"></script>
 *   <script defer src="imp_signal_hold_delay_full_bgm.js"></script>
 *   <script>
 *     // ボタン押下後などのユーザー操作内で再生:
 *     const bgm = new window.GameBgmEngine.GameBgmPlayer({ track: window.GAME_BGM_TRACK });
 *     bgm.play();
 *   </script>
 */
(function (global) {
  'use strict';

  /* BEGIN_GAME_BGM_TRACK_JSON */
  const TRACK_DATA = {
  "format": "unison-bgm-track",
  "formatVersion": 1,
  "exportedBy": "J-Fusion & Train BGM Studio Ver.0.19",
  "exportedAt": "2026-12-01T09:36:52.130Z",
  "id": "imp_signal_hold_delay",
  "num": "IMP",
  "titleEn": "Signal Hold Delay",
  "titleJa": "遅延発生・信号待ちの焦燥",
  "genre": "マイナー・ジャズファンク／サスペンスBGM",
  "keyLabel": "C Minor",
  "bpm": 116,
  "swing": 0.12,
  "volume": 0.5,
  "useSynth": true,
  "leadEnabled": false,
  "partsEnabled": {
    "lead": false,
    "bass": true,
    "chord": true,
    "arp": true,
    "drums": true
  },
  "delayEnabled": true,
  "leadVoiceId": "original",
  "leadVoiceLabel": "ORIG Track Original",
  "loopMode": "full",
  "sectionMode": "AB",
  "sections": {
    "A": "A: 信号確認のための停車",
    "B": "B: 迫る発車時刻と徐行の焦り"
  },
  "accentColor": "#f59e0b",
  "accentGlow": "rgba(245, 158, 11, 0.48)",
  "delayCfg": {
    "feedback": 0.3,
    "lpf": 2100,
    "wet": 0.19
  },
  "simplePresets": {
    "lead": {
      "wave": "square",
      "gain": 0.19,
      "attack": 0.006,
      "release": 0.12
    },
    "bass": {
      "wave": "sawtooth",
      "gain": 0.27,
      "attack": 0.004,
      "release": 0.08
    },
    "chord": {
      "wave": "square",
      "gain": 0.075,
      "attack": 0.005,
      "release": 0.1
    },
    "arp": {
      "wave": "square",
      "gain": 0.075,
      "attack": 0.002,
      "release": 0.06
    }
  },
  "synthPresets": {
    "lead": {
      "voices": 2,
      "wave": "square",
      "subOsc": {
        "enabled": true,
        "wave": "sawtooth",
        "gain": 0.36,
        "octave": -1
      },
      "detuneSpread": 8,
      "stereoSpread": 0.36,
      "gain": 0.24,
      "filter": {
        "stages": 2,
        "q": 3.4,
        "keyTrack": 1.2,
        "baseHz": 240,
        "velSensitivity": 1.6,
        "envAmount": 2800,
        "attack": 0.008,
        "decay": 0.16,
        "sustain": 0.38,
        "release": 0.14
      },
      "amp": {
        "attack": 0.006,
        "decay": 0.14,
        "sustain": 0.72,
        "release": 0.14
      }
    },
    "bass": {
      "voices": 3,
      "wave": "sawtooth",
      "subOsc": {
        "enabled": true,
        "wave": "square",
        "gain": 0.55,
        "octave": -1
      },
      "detuneSpread": 7,
      "stereoSpread": 0.18,
      "gain": 0.28,
      "filter": {
        "stages": 2,
        "q": 2.8,
        "keyTrack": 0.9,
        "baseHz": 105,
        "velSensitivity": 1.5,
        "envAmount": 2500,
        "attack": 0.003,
        "decay": 0.1,
        "sustain": 0.16,
        "release": 0.08
      },
      "amp": {
        "attack": 0.003,
        "decay": 0.1,
        "sustain": 0.58,
        "release": 0.08
      }
    },
    "chord": {
      "voices": 3,
      "wave": "square",
      "subOsc": {
        "enabled": false
      },
      "detuneSpread": 15,
      "stereoSpread": 0.82,
      "gain": 0.085,
      "filter": {
        "stages": 2,
        "q": 2.2,
        "keyTrack": 1.05,
        "baseHz": 310,
        "velSensitivity": 1.35,
        "envAmount": 2600,
        "attack": 0.004,
        "decay": 0.11,
        "sustain": 0.18,
        "release": 0.12
      },
      "amp": {
        "attack": 0.004,
        "decay": 0.11,
        "sustain": 0.42,
        "release": 0.12
      }
    },
    "arp": {
      "voices": 2,
      "wave": "square",
      "subOsc": {
        "enabled": true,
        "wave": "triangle",
        "gain": 0.22,
        "octave": 1
      },
      "detuneSpread": 6,
      "stereoSpread": 0.88,
      "gain": 0.085,
      "filter": {
        "stages": 1,
        "q": 2.4,
        "keyTrack": 1.3,
        "baseHz": 720,
        "velSensitivity": 1.2,
        "envAmount": 2900,
        "attack": 0.002,
        "decay": 0.06,
        "sustain": 0.04,
        "release": 0.07
      },
      "amp": {
        "attack": 0.002,
        "decay": 0.06,
        "sustain": 0.08,
        "release": 0.07
      }
    }
  },
  "leadDurRatio": 0.82,
  "chords": [
    {
      "name": "Cm7",
      "root": 36,
      "notes": [
        60,
        63,
        67,
        70
      ]
    },
    {
      "name": "Fm7",
      "root": 41,
      "notes": [
        60,
        63,
        65,
        68
      ]
    },
    {
      "name": "Dm7b5",
      "root": 38,
      "notes": [
        60,
        62,
        65,
        68
      ]
    },
    {
      "name": "G7b9",
      "root": 43,
      "notes": [
        59,
        62,
        65,
        68
      ]
    },
    {
      "name": "Cm7",
      "root": 36,
      "notes": [
        60,
        63,
        67,
        70
      ]
    },
    {
      "name": "Ab7",
      "root": 44,
      "notes": [
        60,
        63,
        66,
        68
      ]
    },
    {
      "name": "Dm7b5",
      "root": 38,
      "notes": [
        60,
        62,
        65,
        68
      ]
    },
    {
      "name": "G7#9",
      "root": 43,
      "notes": [
        59,
        63,
        65,
        67
      ]
    },
    {
      "name": "Fm7",
      "root": 41,
      "notes": [
        60,
        63,
        65,
        68
      ]
    },
    {
      "name": "Bb7",
      "root": 46,
      "notes": [
        62,
        65,
        68,
        70
      ]
    },
    {
      "name": "EbMaj7",
      "root": 39,
      "notes": [
        62,
        63,
        67,
        70
      ]
    },
    {
      "name": "AbMaj7",
      "root": 44,
      "notes": [
        60,
        63,
        67,
        68
      ]
    },
    {
      "name": "Dm7b5",
      "root": 38,
      "notes": [
        60,
        62,
        65,
        68
      ]
    },
    {
      "name": "G7b9",
      "root": 43,
      "notes": [
        59,
        62,
        65,
        68
      ]
    },
    {
      "name": "Cm9",
      "root": 36,
      "notes": [
        62,
        63,
        67,
        70
      ]
    },
    {
      "name": "G7alt",
      "root": 43,
      "notes": [
        59,
        63,
        65,
        68
      ]
    }
  ],
  "melody": [
    [
      0,
      72,
      2,
      0.92
    ],
    [
      3,
      75,
      2,
      0.88
    ],
    [
      6,
      79,
      2,
      0.94
    ],
    [
      10,
      75,
      2,
      0.84
    ],
    [
      14,
      74,
      2,
      0.86
    ],
    [
      16,
      77,
      2,
      0.92
    ],
    [
      19,
      80,
      2,
      0.9
    ],
    [
      22,
      77,
      2,
      0.86
    ],
    [
      26,
      75,
      2,
      0.84
    ],
    [
      28,
      72,
      3,
      0.86
    ],
    [
      32,
      74,
      2,
      0.9
    ],
    [
      35,
      77,
      2,
      0.88
    ],
    [
      38,
      80,
      3,
      0.94
    ],
    [
      42,
      77,
      2,
      0.86
    ],
    [
      44,
      74,
      3,
      0.84
    ],
    [
      48,
      79,
      2,
      0.92
    ],
    [
      51,
      80,
      2,
      0.94
    ],
    [
      54,
      77,
      2,
      0.88
    ],
    [
      58,
      74,
      2,
      0.86
    ],
    [
      60,
      71,
      3,
      0.9
    ],
    [
      64,
      72,
      2,
      0.94
    ],
    [
      67,
      75,
      2,
      0.9
    ],
    [
      70,
      79,
      2,
      0.94
    ],
    [
      72,
      82,
      3,
      0.96
    ],
    [
      76,
      79,
      3,
      0.88
    ],
    [
      80,
      80,
      2,
      0.94
    ],
    [
      83,
      78,
      2,
      0.9
    ],
    [
      86,
      75,
      2,
      0.88
    ],
    [
      90,
      78,
      2,
      0.86
    ],
    [
      92,
      80,
      3,
      0.9
    ],
    [
      96,
      80,
      2,
      0.92
    ],
    [
      99,
      77,
      2,
      0.88
    ],
    [
      102,
      74,
      2,
      0.86
    ],
    [
      106,
      77,
      2,
      0.88
    ],
    [
      108,
      80,
      3,
      0.92
    ],
    [
      112,
      83,
      2,
      0.96
    ],
    [
      115,
      79,
      2,
      0.9
    ],
    [
      118,
      77,
      2,
      0.88
    ],
    [
      122,
      75,
      2,
      0.92
    ],
    [
      125,
      74,
      2,
      0.86
    ],
    [
      128,
      84,
      3,
      0.96
    ],
    [
      132,
      80,
      2,
      0.9
    ],
    [
      135,
      77,
      2,
      0.88
    ],
    [
      138,
      80,
      2,
      0.9
    ],
    [
      141,
      82,
      2,
      0.88
    ],
    [
      144,
      82,
      3,
      0.94
    ],
    [
      148,
      80,
      2,
      0.88
    ],
    [
      151,
      77,
      2,
      0.86
    ],
    [
      154,
      74,
      2,
      0.84
    ],
    [
      157,
      77,
      2,
      0.88
    ],
    [
      160,
      79,
      3,
      0.94
    ],
    [
      164,
      82,
      2,
      0.9
    ],
    [
      167,
      86,
      3,
      0.96
    ],
    [
      171,
      82,
      2,
      0.88
    ],
    [
      174,
      79,
      2,
      0.86
    ],
    [
      176,
      80,
      3,
      0.94
    ],
    [
      180,
      79,
      2,
      0.88
    ],
    [
      183,
      75,
      2,
      0.86
    ],
    [
      186,
      79,
      2,
      0.88
    ],
    [
      189,
      80,
      2,
      0.9
    ],
    [
      192,
      84,
      2,
      0.96
    ],
    [
      195,
      80,
      2,
      0.92
    ],
    [
      198,
      77,
      2,
      0.88
    ],
    [
      201,
      80,
      2,
      0.9
    ],
    [
      204,
      84,
      3,
      0.94
    ],
    [
      208,
      83,
      2,
      0.96
    ],
    [
      211,
      80,
      2,
      0.92
    ],
    [
      214,
      77,
      2,
      0.88
    ],
    [
      217,
      74,
      2,
      0.86
    ],
    [
      220,
      77,
      3,
      0.9
    ],
    [
      224,
      75,
      2,
      0.94
    ],
    [
      227,
      74,
      2,
      0.9
    ],
    [
      230,
      72,
      3,
      0.92
    ],
    [
      234,
      75,
      2,
      0.88
    ],
    [
      237,
      79,
      2,
      0.9
    ],
    [
      240,
      80,
      2,
      0.94
    ],
    [
      242,
      79,
      2,
      0.9
    ],
    [
      244,
      77,
      2,
      0.88
    ],
    [
      246,
      75,
      2,
      0.92
    ],
    [
      248,
      74,
      2,
      0.88
    ],
    [
      250,
      71,
      2,
      0.92
    ],
    [
      253,
      74,
      2,
      0.88
    ]
  ],
  "backing": {
    "bass": {
      "mode": "pattern",
      "pattern": {
        "0": {
          "offset": 0,
          "vel": 0.94,
          "dur": 1.4
        },
        "3": {
          "offset": 0,
          "vel": 0.82,
          "dur": 1.1
        },
        "6": {
          "offset": 7,
          "vel": 0.88,
          "dur": 1.3
        },
        "10": {
          "offset": 10,
          "vel": 0.86,
          "dur": 1.2
        },
        "12": {
          "offset": 12,
          "vel": 0.9,
          "dur": 1.2
        },
        "15": {
          "offset": 11,
          "vel": 0.8,
          "dur": 0.9
        }
      }
    },
    "chord": {
      "hitsA": [
        {
          "s": 2,
          "dur": 1.1,
          "vel": 0.82
        },
        {
          "s": 7,
          "dur": 1.2,
          "vel": 0.78
        },
        {
          "s": 13,
          "dur": 1.1,
          "vel": 0.8
        }
      ],
      "hitsB": [
        {
          "s": 0,
          "dur": 1,
          "vel": 0.86
        },
        {
          "s": 3,
          "dur": 1,
          "vel": 0.8
        },
        {
          "s": 6,
          "dur": 1.1,
          "vel": 0.84
        },
        {
          "s": 10,
          "dur": 1,
          "vel": 0.78
        },
        {
          "s": 14,
          "dur": 1.2,
          "vel": 0.86
        }
      ]
    },
    "arp": {
      "mode": "ordered",
      "order": [
        0,
        3,
        1,
        2,
        0,
        3,
        2,
        1
      ],
      "octMode": "fixed12",
      "velMain": 0.56,
      "velSub": 0.36,
      "durSteps": 0.5
    },
    "drums": "jazzfunk"
  }
};
  /* END_GAME_BGM_TRACK_JSON */

  global.GAME_BGM_TRACK = TRACK_DATA;
  global.GAME_BGM_TRACKS = global.GAME_BGM_TRACKS || {};
  global.GAME_BGM_TRACKS[TRACK_DATA.id] = TRACK_DATA;
})(window);
