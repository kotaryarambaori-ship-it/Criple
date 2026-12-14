# Sailesh Kumar — Truck Owner Website

Responsive website for Sailesh Kumar, Truck Owner, Village Post Panduwa, Prayagraj, Uttar Pradesh.

## Included
- Mobile-friendly landing page and real section navigation
- Truck fleet and transport service information
- Booking enquiry form saved to PostgreSQL
- Owner-protected photo upload from a phone gallery/camera
- Cloudinary image storage and public gallery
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
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`: Cloudinary credentials for persistent photo storage.

The site can render without optional services, but booking storage requires PostgreSQL and permanent photo uploads require both PostgreSQL and Cloudinary. Do not put real secrets in this repository.

## Render
The included `render.yaml` describes an Oregon web service and PostgreSQL database. Review the generated database plan and add the Cloudinary credentials and a strong `ADMIN_KEY` in the Render dashboard. Deploying to Render is a separate step from committing these files to GitHub.

## Admin photo upload
Open the Gallery section, expand **Owner Admin**, enter the `ADMIN_KEY`, select photos from the phone, and upload. Photos are stored in Cloudinary and their URLs in PostgreSQL.
