const AIRouter = (() => {
  function scoreModelId(id) {
    if (/exp|image|audio|tts|8b|computer|embedding|aqa|robotics|veo|imagen|gemma/i.test(id)) return null;
    if (/^gemini-flash-latest$/i.test(id)) return { tier: 2, ver: 0, sub: 1 };
    if (/^gemini-flash-lite-latest$/i.test(id)) return { tier: 4, ver: 0, sub: 1 };

    const m = id.match(/^gemini-(\d+(?:\.\d+)?)-([a-z0-9-]+)$/i);
    if (!m) return null;
    const ver = parseFloat(m[1]);
    const suffix = m[2].toLowerCase();
    if (/pro/i.test(suffix)) return null;

    const isLite = /lite/.test(suffix);
    const isPreview = /preview/.test(suffix);
    let tier = 1;
    if (isLite) tier = 3;
    else if (isPreview) tier = 2;

    return { tier, ver, sub: isPreview ? 0 : 1 };
  }

  function discoverLatestFlashModels(apiKey) {
    const cache = CacheService.getScriptCache();
    const cached = cache.get('GEMINI_FLASH_MODELS_V2');
    if (cached) return JSON.parse(cached);

    try {
      const buckets = { 1: [], 2: [], 3: [], 4: [] };
      let pageToken = '';
      let page = 0;

      do {
        const qs = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
        const url = `${Config.DEFAULTS.GEMINI_API_BASE}/models?pageSize=100${qs}`;
        const data = JSON.parse(Http.fetchWithRetry(url, { headers: { 'x-goog-api-key': apiKey } }, 2).getContentText());

        (data.models || []).forEach(m => {
          if (!(m.supportedGenerationMethods || []).includes('generateContent')) return;
          const id = (m.name || '').replace(/^models\//, '');
          const scored = scoreModelId(id);
          if (scored) buckets[scored.tier].push({ id, ver: scored.ver, sub: scored.sub });
        });

        pageToken = data.nextPageToken || '';
        page++;
      } while (pageToken && page < 5);

      const sortDesc = arr => arr.sort((a, b) => (b.ver - a.ver) || (b.sub - a.sub));
      sortDesc(buckets[1]);
      sortDesc(buckets[2]);
      sortDesc(buckets[3]);
      sortDesc(buckets[4]);

      const ordered = [];
      const addUnique = id => { if (id && !ordered.includes(id)) ordered.push(id); };
      buckets[1].slice(0, 2).forEach(x => addUnique(x.id));
      buckets[2].slice(0, 1).forEach(x => addUnique(x.id));
      buckets[3].slice(0, 2).forEach(x => addUnique(x.id));
      buckets[4].slice(0, 1).forEach(x => addUnique(x.id));

      if (ordered.length > 0) {
        cache.put('GEMINI_FLASH_MODELS_V2', JSON.stringify(ordered), 21600);
        return ordered;
      }
    } catch (e) {
      Logger.log('Model discovery warning (using defaults): ' + e.message);
    }
    return ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3-flash-preview', 'gemini-3.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-flash-lite-latest'];
  }

  function resolveCandidateModels(apiKey, cfg) {
    const discovered = discoverLatestFlashModels(apiKey);
    if (!cfg.llmModel || cfg.llmModel === 'auto') {
      return cfg.autoModelFallback ? discovered : [discovered[0]];
    }
    const list = [cfg.llmModel];
    if (cfg.autoModelFallback) discovered.forEach(m => { if (!list.includes(m)) list.push(m); });
    return list;
  }

  function invokeJson(apiKey, cfg, systemPrompt, payload, responseSchema) {
    if (!apiKey) throw new Error('GEMINI_API_KEY is missing.');
    const candidates = resolveCandidateModels(apiKey, cfg);
    const errors = [];

    for (const model of candidates) {
      const endpoint = `${Config.DEFAULTS.GEMINI_API_BASE}/models/${model}:generateContent`;
      const body = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ parts: [{ text: JSON.stringify(payload) }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema,
          maxOutputTokens: 8192
        }
      };

      try {
        const res = Http.fetchWithRetry(endpoint, {
          method: 'post', contentType: 'application/json',
          headers: { 'x-goog-api-key': apiKey }, payload: JSON.stringify(body)
        }, 3);
        const parsed = JSON.parse(res.getContentText());
        const cand = parsed.candidates && parsed.candidates[0];
        if (!cand || !cand.content || !cand.content.parts || !cand.content.parts[0]) {
          throw new Error(`Empty response (finishReason: ${cand ? cand.finishReason : 'UNKNOWN'})`);
        }
        return JSON.parse(cand.content.parts[0].text);
      } catch (err) {
        if (/HTTP 40[013]/.test(err.message)) throw err;
        errors.push(`${model}: ${err.message}`);
        Logger.log(`Model "${model}" unavailable/quota-limited (${err.message}); trying next...`);
      }
    }
    throw new Error(`All AI models failed -> ${errors.join(' | ')}`);
  }

  function generatePlan(payload, apiKey, cfg) {
    const prompt = [
      'You are an elite, evidence-based coach for any endurance, strength, or hybrid sport.',
      'Generate daysCount daily plans starting at startDate.',
      'Rules: 1) Progress weekly load <=15%. 2) Never stack two HARD days consecutively.',
      '3) Respect seasonContext.phase (POST_ULTRA_OR_MARATHON_RECOVERY = strictly Z1/mobility; TAPER = cut volume 25-50%; PEAK_SPECIFICITY = match nextRace.type).',
      '4) Format every non-Rest description with newline-separated bullet lines (\\n\u2022 Warm-up: ...\\n\u2022 Main Set: ...\\n\u2022 Cooldown: ...). Be specific (exercises/sets/reps/RPE or distance/pace/Target HR) and keep it concise.',
      '5) If includeNutrition is true, include daily kcal & macros at the bottom.'
    ].join('\n');

    const schema = {
      type: 'OBJECT',
      properties: {
        coachNote: { type: 'STRING' },
        updatedMemory: { type: 'STRING' },
        days: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              date: { type: 'STRING' }, title: { type: 'STRING' }, startHour: { type: 'INTEGER' },
              durationMin: { type: 'INTEGER' }, gymMin: { type: 'INTEGER' },
              sport: { type: 'STRING', enum: ['Run', 'Ride', 'Swim', 'WeightTraining', 'Crossfit', 'Rowing', 'Yoga', 'Rest'] },
              tier: { type: 'STRING', enum: ['KEY', 'SUPPORT', 'RECOVERY'] },
              intensity: { type: 'STRING', enum: ['EASY', 'MODERATE', 'HARD'] },
              targetKm: { type: 'NUMBER' }, targetMaxHR: { type: 'INTEGER' }, locked: { type: 'BOOLEAN' },
              description: { type: 'STRING' }
            },
            required: ['date', 'title', 'startHour', 'durationMin', 'sport', 'tier', 'intensity', 'description']
          }
        }
      },
      required: ['coachNote', 'updatedMemory', 'days']
    };
    return invokeJson(apiKey, cfg, prompt, payload, schema);
  }

  function adjustPlan(payload, apiKey, cfg) {
    const prompt = [
      'You are an elite adaptive coach managing the next 7 days on the "Training" calendar.',
      'Rules: 1) Never cram missed SUPPORT workouts. 2) Never place two HARD days back-to-back.',
      '3) Respect seasonContext.phase & readiness/ACWR/HR drift. 4) Preserve user format & meta.locked=true events; include exact Target HR (bpm) & pace (min/km) for endurance.'+
      ''
    ].join('\n');

    const schema = {
      type: 'OBJECT',
      properties: {
        coachNote: { type: 'STRING' },
        updatedMemory: { type: 'STRING' },
        patches: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              id: { type: 'STRING' }, action: { type: 'STRING', enum: ['update', 'delete'] },
              newDate: { type: 'STRING' }, newTitle: { type: 'STRING' }, newDescription: { type: 'STRING' },
              newIntensity: { type: 'STRING', enum: ['EASY', 'MODERATE', 'HARD'] },
              newTargetKm: { type: 'NUMBER' }, newTargetMin: { type: 'INTEGER' }
            },
            required: ['id', 'action']
          }
        }
      },
      required: ['coachNote', 'updatedMemory', 'patches']
    };
    return invokeJson(apiKey, cfg, prompt, payload, schema);
  }

  return { resolveCandidateModels, generatePlan, adjustPlan };
})();
