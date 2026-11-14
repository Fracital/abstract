# Abstract

## hCaptcha setup

Chat signups, sign-ins, and AI requests require hCaptcha. The server rejects these requests until both hCaptcha keys are configured.

1. Create an hCaptcha account and add a site for each environment you use.
2. Add the production hostname (and `localhost` for local development) to that site's allowed hostnames.
3. Copy its site key and secret key into the server's `.env.local` file:

   ```env
   ai_hcaptcha_site_key=your-site-key
   ai_hcaptcha_secret_key=your-secret-key
   ```

4. Keep the secret key on the server. Do not add it to frontend environment variables or commit it.
5. Restart the server and try creating an account, signing in, and sending an AI message. hCaptcha can show a challenge if it needs one.

The site key is public and is served to the browser. The secret stays in `.env.local`; the server verifies each one-use response with hCaptcha.

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `oxlint-tsgolint` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
