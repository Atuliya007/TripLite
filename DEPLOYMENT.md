# TripLite deployment preparation

TripLite keeps the existing Express API, MongoDB models, and Mongo-backed session store. The Vercel entry point in `api/[...path].js` exports the existing app; Vite builds the React SPA into `dist/client`. See [Vercel's Express deployment guide](https://vercel.com/docs/frameworks/backend/express) for platform behavior.

## MongoDB Atlas

1. Create a dedicated production Atlas cluster and database user. Use a unique password and grant only the database permissions this application needs.
2. Configure Atlas Network Access for the deployment environment. Vercel serverless egress addresses can change; use a documented, appropriately restricted network strategy for your Atlas tier rather than assuming a fixed IP.
3. Copy the Atlas connection string into Vercel as `MONGODB_URI`. Keep the URI out of source control.

## Vercel setup

1. Import this repository into Vercel.
2. Keep the repository root as the project root. The included `vercel.json` sets `npm run build` and `dist/client`.
3. Add `MONGODB_URI`, `SESSION_SECRET`, `APP_BASE_URL`, and `APP_TIME_ZONE` in Vercel Project Settings for Production, Preview, and Development as appropriate. Generate a unique session secret of at least 32 bytes for each environment.
4. Deploy a preview first. Confirm that `/api/health` responds and the deployment serves the SPA at `/` and a nested route such as `/calendar`.
5. Exercise registration, login, refresh/session persistence, trip CRUD, checklist, expenses, profile image upload, and logout against the preview database before promoting it.

## External services and limits

Weather and geocoding currently use Open-Meteo's public endpoints, with a short process cache. The free service is limited to non-commercial use; obtain a suitable subscription or replace the provider adapter before commercial use ([terms](https://open-meteo.com/en/terms), [pricing](https://open-meteo.com/en/pricing)). Forecasts are actual forecast data only, limited by provider availability (currently up to 16 days), and the calendar explains when dates are outside that window. Weather failures do not prevent trip planning.

Map tiles and embeds use OpenStreetMap. Keep visible attribution and follow its [tile usage policy](https://operations.osmfoundation.org/policies/tiles/). The public tile service has no production SLA; use a suitable contracted tile provider for high-traffic commercial deployment. Place suggestions use the community Overpass API and are cached; its service can rate-limit or be unavailable.

## Security and operations

- Set `SESSION_SECRET` and `MONGODB_URI` only in the host's secret settings.
- Keep `NODE_ENV=production` and configure `TRUST_PROXY_HOPS` to match the hosting proxy configuration.
- The app uses same-origin session cookies and MongoDB-backed sessions. Do not enable broad credentialed CORS without an explicit trusted-origin design.
- New profile images are stored in MongoDB rather than local disk. Existing legacy file-based profile images may need migration before removing the old `uploads` folder.
- `npm run build` and `npm test` are useful local checks; authentication integration tests require a dedicated disposable `MONGODB_TEST_URI`.

This repository is prepared for deployment; it has not been deployed or exercised against a Vercel project or production Atlas account.
