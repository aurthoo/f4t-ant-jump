# Free4Talk Profile Compliance and Resubmission Plan

**Goal:** Make Ant Jump display Free4Talk-provided participant names and avatars, then prepare and publish a new version for review.

**Architecture:** Add a small React profile component that embeds the documented Free4Talk external-app-client iframe for names and avatars. Use it for lobby and results participants; remove participant identity text drawn over ants on the canvas. Bump the package version, build the production bundle, and use the existing GitHub Pages workflow for deployment.

**Tech Stack:** React, TypeScript, CSS, Vite, GitHub Actions Pages.

**Spec:** [Free4Talk Integration Guide, section 5](https://github.com/daoquangphuong/app-store/blob/main/Integration-Guide.md#5-display-participant-profiles)

## Constraints

- Use session participant IDs supplied by Free4Talk.
- Use the documented `external-app-client.html` iframe with `type=name` and `type=avatar`, sandboxed with `allow-scripts allow-same-origin`.
- Do not collect or independently retrieve profile data.
- Remove locally fabricated participant names from the game canvas.
- Preserve current multiplayer behavior.

## Tasks

1. Add a reusable `ParticipantProfile` React component that URL-encodes session IDs and embeds Free4Talk name and avatar iframes with accessible titles and dimensions.
2. Use it in lobby and result rows and the winner display. Remove generated name labels and related state from canvas player rendering.
3. Bump version from 1.1.0 to 1.1.1; run production build and lint; inspect the diff and existing GitHub Pages deployment workflow.
4. Commit and push the release to the default branch, then submit a review request noting the profile iframe fix.

