# Nehaz & Ashna · The Wedding Camera

Guests take or upload photos at **Sanchak (19 Dec)**, **Nikah (21 Dec)** and **Walima (23 Dec)**.
Photos stay hidden ("developing") until Nehaz or Ashna approves them **and** the reveal time passes:

| Event   | Venue                 | Uploads open      | Everyone can see approved photos |
|---------|-----------------------|-------------------|----------------------------------|
| Sanchak | Crown Banjara Banquet | 19 Dec, 00:00 IST | 21 Dec, 00:00 IST (Nikah day)    |
| Nikah   | Metro Convention      | 21 Dec, 00:00 IST | 23 Dec, 00:00 IST (Walima day)   |
| Walima  | Metro Convention      | 23 Dec, 00:00 IST | 24 Dec, 00:00 IST (next day)     |

Guests always see their own photos and can delete them. The database enforces these rules,
so nobody can get photos early by poking at the website code.

## Files

```
index.html          guest page
styles.css          design
app.js              upload, gallery, viewer, delete
config.js           your Supabase URL + key (empty = demo mode)
supabase/schema.sql database tables, reveal schedule, access rules, storage bucket
```

## Try it now (demo mode)

With `config.js` left empty, the site runs on sample photos and nothing is uploaded.
Open it through any local server, e.g. `python3 -m http.server` in this folder, then visit
`http://localhost:8000`. The demo pretends it is Nikah evening (21 Dec). To try another time:
`?now=2026-12-23T20:00:00%2B05:30` (Walima) or `?now=2026-12-01T10:00:00%2B05:30` (before everything opens).

## Going live (about 15 minutes)

1. **Create a Supabase project** at supabase.com. Choose the **Mumbai (ap-south-1)** region, since most guests are in Hyderabad.
2. **Turn on guest sign-in:** Authentication → Sign In / Providers → enable **Anonymous sign-ins**.
   (Guests never see a login. Each phone gets a hidden ID, which lets them delete their own photos.)
3. **Run the database setup:** open `supabase/schema.sql`, replace the two placeholder emails
   (`nehaz@example.com`, `ashna@example.com`) with yours, then paste the whole file into SQL Editor → **Run**.
4. **Create your two admin logins:** Authentication → Users → **Add user** → create a user with email + password
   for each of you (same emails as in step 3). You'll use these on the approval page (coming next).
5. **Connect the website:** Project Settings → API → copy the **Project URL** and **anon public** key into `config.js`.
6. **Publish:** push this folder to a GitHub repo and turn on GitHub Pages, like the invitation site.
   Then in Supabase → Authentication → URL Configuration, set **Site URL** to the GitHub Pages address.

## QR codes / links per event

`?e=` picks the event, so print one QR code per event:

- `https://<your-site>/?e=sanchak`
- `https://<your-site>/?e=nikah`
- `https://<your-site>/?e=walima`

Without `?e=`, the site picks the latest event that's open.

## Notes

- Photos are shrunk on the guest's phone before upload (max 2048 px, about 0.5–0.9 MB), and
  480 px previews are made for the grids. That keeps uploads fast on mobile data and storage costs low.
- If a guest clears their browser data or switches phones, they can still upload, but they can't
  delete photos they took on the old phone. Either of you can still delete anything.
- To change a reveal time later, edit the `events` table in Supabase (Table Editor). It takes effect immediately.
- Still to build: the approval page for Nehaz & Ashna (swipe to approve or reject, zip download), and printable QR codes.
