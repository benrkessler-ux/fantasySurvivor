# Tribal Draft: fantasy Survivor

A 2-player fantasy Survivor game: a castaway auction, weekly Survival Picks, a 20-coin Pick'em, and results with standings.

Static site, no build step. Vercel serves it as-is (Framework: Other).

## What's live
- **Accounts:** email + password sign-up (email required for reminders), tribe name, photo and buff color.
- **Groups:** private (invite link or code) or public, 2 players each.
- **League scoring:** edit point values or add house rules. Your rival accepts or declines, and decisions are logged on Results.

Still sample data: the auction, weekly picks, coins and results screens.

## Supabase setup (one time)
1. In Supabase, open **SQL Editor → New query**, paste all of `supabase/schema.sql` and click **Run**.
2. **Authentication → URL Configuration:** set Site URL to `https://fantasysurvivor-five.vercel.app` and add `https://fantasysurvivor-five.vercel.app/**` to Redirect URLs.
3. Optional: **Authentication → Providers → Google** to turn on "Continue with Google".

Settings live in `js/config.js`. The publishable key is designed to be public; the database rules in `schema.sql` control who can read and change what.
