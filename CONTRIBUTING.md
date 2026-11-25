# Contributing & Beta Testing

1. **Run unit tests first:** Copy your changes to Apps Script and run `runSelfTests()` (`src/99_Tests.gs`). All assertions must pass.
2. **Adding a new wearable/app (e.g., Oura, Whoop, Garmin):** Implement `{ name, isEnabled, fetchActivities, fetchReadiness?, healthCheck }` in `src/02_Providers.gs` and register it in `REGISTRY`.
3. **Adding a new coaching trigger:** Append a rule function returning `string | null` to `GATEKEEPER_RULES` in `src/03_CoachEngine.gs`.
4. **Security:** Never commit API keys, tokens, or `.clasp.json`.