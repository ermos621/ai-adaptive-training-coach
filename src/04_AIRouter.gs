const AIRouter = (() => {
  function discoverLatestFlashModels(apiKey) {
    const cache = CacheService.getScriptCache();
    const cached = cache.get('GEMINI_FLASH_MODELS');
    if (cached) return JSON.parse(cached);

    try {
      const flashModels = [], liteModels = [], aliases = [];
      let pageToken = '';
      let page = 0;

      do {
        const qs = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
        const url = `${Config.DEFAULTS.GEMINI_API_BASE}/models?pageSize=100${qs}`;
        const data = JSON.parse(Http.fetchWithRetry(url, { headers: { 'x-goog-api-key': apiKey } }, 2).getContentText());

        (data.models || []).forEach(m => {
          if (!(m.supportedGenerationMethods || []).includes('generateContent')) return;
          const id = (m.name || '').replace(/^models\//, '');
          if (/exp|image|audio|tts|8b|computer/i.test(id)) return;
          if (/^gemini-flash(-lite)?-latest$/i.test(id)) {
            aliases.push(id);
            return;
          }
          const verMatch = id.match(/^gemini-(\d+(?:\.\d+)?)-flash(-lite)?$/i);
          if (!verMatch) return;
          const ver = parseFloat(verMatch[1]);
          if (verMatch[2]) liteModels.push({ id, ver });
          else flashModels.push({ id, ver });
        });

        pageToken = data.nextPageToken || '';
        page++;
      } while (pageToken && page < 5);

      flashModels.sort((a, b) => b.ver - a.ver);
      liteModels.sort((a, b) => b.ver - a.ver);

      const ordered = [];
      if (flashModels.length) ordered.push(flashModels[0].id);
      if (liteModels.length) ordered.push(liteModels[0].id);
      if (flashModels.length > 1) ordered.push(flashModels[1].id);
      aliases.sort().forEach(a => { if (!ordered.includes(a)) ordered.push(a); });

      if (ordered.length > 0) {
        cache.put('GEMINI_FLASH_MODELS', JSON.stringify(ordered), 21600);
        return ordered;
      }
    } catch (e) {
      Logger.log('Model discovery warning (using defaults): ' + e.message);
    }
    return ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-flash-lite-latest'];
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
    let lastErr = null;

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
        }, 2);
        const parsed = JSON.parse(res.getContentText());
        const cand = parsed.candidates && parsed.candidates[0];
        if (!cand || !cand.content || !cand.content.parts || !cand.content.parts[0]) {
          throw new Error(`Empty response (finishReason: ${cand ? cand.finishReason : 'UNKNOWN'})`);
        }
        return JSON.parse(cand.content.parts[0].text);
      } catch (err) {
        lastErr = err;
        if (/HTTP 40[013]/.test(err.message)) throw err;
        Logger.log(`Model "${model}" unavailable/quota-limited (${err.message}); trying next...`);
      }
    }
    throw lastErr;
  }

  function generatePlan(payload, apiKey, cfg) {
    const prompt = [
      'You are an elite, evidence-based coach for any endurance, strength, or hybrid sport.',
      'Generate daysCount daily plans starting at startDate.',
      'Rules: 1) Progress weekly load <=15%. 2) Never stack two HARD days consecutively.',
      '3) Respect seasonContext.phase (POST_ULTRA_OR_MARATHON_RECOVERY = strictly Z1/mobility; TAPER = cut volume 25-50%; PEAK_SPECIFICITY = match nextRace.type).',
      '4) Format every non-Rest description clearly with bullet points: Warm-up, Main Set (specific exercises/sets/reps/RPE for strength, or distance/paces/Target HR for endurance), and Cooldown.',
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
      '3) Respect seasonContext.phase & readiness/ACWR/HR drift. 4) Preserve user format & meta.locked=true events.'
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
