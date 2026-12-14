# Sailesh Kumar — Truck Owner Website

Responsive website for Sailesh Kumar, Truck Owner, Village Post Panduwa, Prayagraj, Uttar Pradesh.

## Included
- Mobile-friendly landing page and real section navigation
- Truck fleet and transport service information
- Booking enquiry form saved to PostgreSQL
- Owner-protected photo upload from a phone gallery/camera
- Photos committed to this GitHub repository and displayed in the public gallery
- Health endpoint: `/api/health`

## Run locally
1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and fill in the values.
4. Run `npm start`.
5. Open `http://localhost:3000`.

## Required online environment variables
- `DATABASE_URL`: PostgreSQL connection string.
- `ADMIN_KEY`: long random secret used to authorize owner photo uploads.
- `GITHUB_TOKEN`: fine-grained GitHub token with Contents read/write permission for this repository.
- `GITHUB_OWNER`, `GITHUB_REPO`, `GITHUB_BRANCH`: repository location (defaults are already set in the app).

No Cloudinary account or credentials are required. Do not put real secrets in this repository.

## Render
The included `render.yaml` describes an Oregon web service and PostgreSQL database. Add the GitHub token as `GITHUB_TOKEN` in Render. Review the generated database plan before applying the Blueprint. Deploying to Render is separate from committing files to GitHub.

## Admin photo upload
Open the Gallery section, expand **Owner Admin**, enter the `ADMIN_KEY`, select photos from your phone, and upload. The server commits each image to `public/uploads/` in this GitHub repository and stores its public URL in PostgreSQL.
