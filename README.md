# Your Legal Navigator

A small website that walks a visitor through a step-by-step guide. Each guide is a
"flow": a set of steps where the next step depends on the answers given so far.
The first guide helps someone in the UK decide whether they can use the small
claims process, and helps them write a letter before claim.

There are two halves:

- **The visitor site** – lists the guides and runs them.
- **The admin area** (`/admin/`) – where people on the admin list create, edit,
  publish, unpublish and delete guides. No coding is needed to build a guide.

It is plain HTML, CSS and JavaScript. There is nothing to install or "build", and
every service it uses has a free plan.

> **Important:** the sample guide is sample content. It was checked against
> official sources in December 2026 (listed at the top of `data/sample-flows.js`),
> but law and court processes change. Have it reviewed before you rely on it.
> The site gives general information, not legal advice.

---

## Contents

1. [How it works in one picture](#1-how-it-works-in-one-picture)
2. [Try it on your own computer](#2-try-it-on-your-own-computer)
3. [What each file is for](#3-what-each-file-is-for)
4. [Building a guide in the admin area](#4-building-a-guide-in-the-admin-area)
5. [Publish the site on GitHub Pages](#5-publish-the-site-on-github-pages)
6. [Connect the database (Supabase)](#6-connect-the-database-supabase)
7. [Adding and removing admins](#7-adding-and-removing-admins)
8. [Backups](#8-backups)
9. [Security: what protects the site](#9-security-what-protects-the-site)
10. [Changing the look and the wording](#10-changing-the-look-and-the-wording)
11. [Not built yet: email steps](#11-not-built-yet-email-steps)
12. [If something goes wrong](#12-if-something-goes-wrong)
13. [Credits and licences](#13-credits-and-licences)

---

## 1. How it works in one picture

```
  Visitor's browser                         Admin's browser
  ┌───────────────────┐                     ┌────────────────────┐
  │ index.html        │                     │ admin/index.html   │
  │ flow.html         │                     │ admin/editor.html  │
  └─────────┬─────────┘                     └─────────┬──────────┘
            │ reads published guides                  │ signs in, then saves
            │ (no sign-in)                            │ and publishes guides
            ▼                                         ▼
  ┌──────────────────────────────────────────────────────────────┐
  │ Supabase (free plan): a Postgres database + sign-in          │
  │   published_flows  – anyone can read                         │
  │   flows (drafts)   – admins only                             │
  │   admins           – who is allowed in                       │
  └──────────────────────────────────────────────────────────────┘

  The pages themselves are hosted free on GitHub Pages.
```

A visitor's answers never leave their browser. They are not sent to the
database, and the site has no cookies, analytics or tracking.

### Demo mode

Until you connect a database, the site runs in **demo mode**:

- visitors see the sample guide from `data/sample-flows.js`;
- the admin area has no sign-in, and changes are saved only in the browser you
  are using. Nobody else sees them.

Demo mode is for trying things out. **Do not treat a demo-mode site as live**:
anyone can open its admin area (they can only change what they themselves see,
but it is confusing). Connect the database (section 6) before you tell people
about the site.

---

## 2. Try it on your own computer

You need [VS Code](https://code.visualstudio.com/) (free).

1. Open VS Code.
2. Choose **File > Open Folder…** and pick this project's folder.
3. Install the **Live Server** extension (one time only):
   click the Extensions icon in the left bar (four squares), search for
   `Live Server` (by Ritwick Dey) and click **Install**.
4. In the file list on the left, right-click `index.html` and choose
   **Open with Live Server**. Your browser opens the site.
5. To see the admin area, add `admin/` to the end of the address in the browser.

When you change a file and save it (**Ctrl+S**), the browser reloads by itself.

Tip: you can also just double-click `index.html`. It works, but Live Server
behaves more like the real website, so prefer that.

---

## 3. What each file is for

```
index.html              Home page: the list of guides
flow.html               The page that runs one guide (flow.html?flow=small-claims)
privacy.html            Privacy page – review and add your contact details
404.html                "Page not found" page
favicon.svg             The small icon in the browser tab

admin/index.html        Admin: sign in and the list of guides
admin/editor.html       Admin: the guide editor

css/base.css            Colours, fonts, spacing, buttons – shared by every page
css/site.css            Styles for the visitor pages (and for printing letters)
css/admin.css           Styles for the admin area

js/config.js            >>> The ONLY file you edit to connect the database <<<
js/util.js              Small shared helpers (safe links, dates, downloads)
js/flow-engine.js       The rules: step types, "which step is next?", checks
js/flow-runner.js       Shows a guide to a visitor, one step at a time
js/store.js             Loads published guides (demo mode or database)
js/home.js              Runs index.html
js/flow-page.js         Runs flow.html
js/admin-store.js       Sign-in, save, publish, delete (demo mode or database)
js/admin-common.js      Shared admin pieces: sign-in check, pop-ups, messages
js/admin-list.js        Runs admin/index.html
js/admin-editor.js      Runs admin/editor.html (toolbar, forms, undo, save)
js/flow-canvas.js       The canvas: drag boxes, draw arrows, zoom
js/flow-map.js          The simple read-only map shown on phones
js/vendor/supabase.js   Supabase's own library (not ours – do not edit)

data/sample-flows.js    The sample small claims guide
fonts/                  The two fonts, stored here so nothing loads from elsewhere
supabase/schema.sql     Sets up the database tables and security rules
.github/workflows/keep-supabase-awake.yml
                        A daily visit to the database so the free plan stays awake
.nojekyll               Tells GitHub Pages to publish the files exactly as they are
```

Every file starts with a comment explaining what it does.

---

## 4. Building a guide in the admin area

Open the admin area, then **New guide** (or **Edit** on an existing one).

A guide is made of **steps**. There are five kinds:

| Step type | What the visitor sees | Typical use |
|---|---|---|
| Information | Some text and a Continue button | Explaining something |
| Question | One question (choices, text, number, money or date) | Asking for an answer |
| Branch | Nothing – it is invisible | Choosing the next step from earlier answers, for example "amount is more than 10000" |
| Document | A short form, then a finished document | Letters. The visitor can print it, save it as a PDF, download it for Word, or copy the text |
| Outcome | A final page with next steps and links | The end of a path |

### The canvas

On a tablet or computer the editor opens on the **Canvas**: every step is a
box, and every path a visitor can take is an arrow.

| To do this | Do this |
|---|---|
| Add a step | Click one of the **Add** buttons, or drag it to the place you want |
| Edit a step | Click its box. The form opens on the right. **Close** hides it again |
| Move a step | Drag its box. Positions are saved with the guide |
| Connect two steps | Drag from a dot on the right of a box to the box that comes next |
| Add the next step in one go | Drag from a dot to an empty space, then choose the kind of step |
| Point a path somewhere else | Drag from the same dot to a different box |
| Remove an arrow | Click the arrow, then its red cross (or press **Delete**) |
| Delete a step | Click the small **bin** in the corner of its box. A pop-up asks you to confirm and lists the arrows that will be left unconnected |
| Change the kind of step | Click the box, then use **Kind of step** in the form |
| Choose the first step | Click the box, then **Make this the first step** |
| Move around | Drag the background, or scroll |
| Zoom | **Ctrl + scroll**, pinch on a touch screen, or the buttons bottom left. **Fit** shows everything |
| Edit the guide's title or description | Click the **title** at the top of the page (or **Guide details**) |
| Tidy the layout | **Tidy up** lines the boxes up again from left to right |
| Undo a mistake | **Undo** / **Redo**, or **Ctrl+Z** / **Ctrl+Y** |

How to read a box:

- Each row at the bottom of a box is one way out of that step: one per choice
  in a question, one per rule in a Branch (plus "Otherwise").
- A **solid dot** is connected. A **hollow red dot** leads nowhere yet.
- A red or amber **!** means the checks found something in that step. Click the
  box to see what.
- The dark **FIRST STEP** label marks where visitors begin.

Prefer a list? Click **List** next to **Canvas** to see the steps as a numbered
list with the form beside it. Both views edit the same guide, so you can switch
at any time. On a phone only the list is shown, because a canvas needs room.

With the keyboard: **Tab** moves between boxes, **Enter** opens one, the arrow
keys move it, and **Delete** removes it.

### Useful things to know

- Each choice in a question can lead to a different step. That is how paths split.
- Each question has a short **answer name** (for example `amount`). Write
  `{{amount}}` in later text or in a document and the visitor's answer appears
  there. `{{today}}` gives today's date.
- **Checks** lists anything that is broken (for example a choice that leads
  nowhere). A guide with problems cannot be published.
- Click the guide's **title** at the top to edit the title, the web address
  name and the description. (**Guide details** in the toolbar does the same.)
- **Preview** lets you try the guide exactly as a visitor would.
- **Save draft** saves your work without changing what visitors see.
  **Publish** makes the saved version live. **Unpublish** (on the list page)
  hides a guide again without deleting it.
- Undo only remembers changes made since you opened the page. Closing the page
  without saving loses unsaved work (the browser warns you first).

---

## 5. Publish the site on GitHub Pages

You do this once. After that, publishing a change is three clicks (step 5.3).

### 5.1 One-time setup on your computer

1. Install [Git for Windows](https://git-scm.com/download/win). Accept the
   default options. Then close and reopen VS Code.
2. In VS Code, open this folder (**File > Open Folder…**).
3. Open the terminal: **Terminal > New Terminal**.
4. Tell Git who you are (use your own name and the email on your GitHub account):

   ```
   git config --global user.name "Your Name"
   git config --global user.email "you@example.com"
   ```

5. Send the files to GitHub. Type these lines one at a time, pressing Enter
   after each:

   ```
   git init -b main
   git add .
   git commit -m "First version of the site"
   git remote add origin https://github.com/Bri-git-te/your-legal-navigator.git
   git push -u origin main
   ```

   The first time, a window opens asking you to sign in to GitHub. Sign in and
   allow it.

   If the first line says the folder is already a Git repository, that is fine:
   carry on with the next line.

### 5.2 Switch on GitHub Pages

1. Go to <https://github.com/Bri-git-te/your-legal-navigator>.
2. Click **Settings** (top right of the repository), then **Pages** in the left menu.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
4. Set **Branch** to `main` and the folder to `/ (root)`, then click **Save**.
5. Wait a minute or two and refresh the page. The address of your site appears
   at the top:

   **<https://bri-git-te.github.io/your-legal-navigator/>**

The repository must be **public** for GitHub Pages to be free.

### 5.3 Publishing a change later

1. Edit and save the file in VS Code.
2. Click the **Source Control** icon in the left bar (three dots joined by lines).
3. Type a short note in the **Message** box (for example "Update privacy page"),
   click **Commit**, then click **Sync Changes**.

The live site updates in about a minute.

Note: guides themselves are **not** published this way. Once the database is
connected, guides are saved and published from the admin area and appear
straight away.

---

## 6. Connect the database (Supabase)

[Supabase](https://supabase.com/) gives you a hosted database and sign-in on a
free plan. This takes about 15 minutes. The Supabase dashboard is redesigned
from time to time, so a button may have moved slightly, but the names below
should still be there.

### 6.1 Create the project

1. Go to <https://supabase.com/> and sign up (signing in with GitHub is easiest).
2. Click **New project**.
3. Give it a name (for example `your-legal-navigator`).
4. Click **Generate a password** for the database password and save it in your
   password manager. You will rarely need it.
5. Choose a region close to your visitors, such as **London**.
6. Click **Create new project** and wait for it to finish setting up.

### 6.2 Create the tables and security rules

1. In the left menu click **SQL Editor**, then **New query**.
2. In VS Code open `supabase/schema.sql`, select everything (**Ctrl+A**) and
   copy it (**Ctrl+C**).
3. Paste it into the SQL Editor (**Ctrl+V**) and click **Run**.
4. You should see "Success. No rows returned". If Supabase warns that the query
   contains destructive operations, that is expected (the file replaces its own
   security rules so it can be run again safely). Confirm.

### 6.3 Stop strangers creating accounts

1. In the left menu click **Authentication**, then **Sign In / Providers**.
2. Turn **off** "Allow new users to sign up" and save.

(Even with this left on, a stranger who signed up could not see or change
anything, because they would not be on the admin list. Turning it off is tidier.)

### 6.4 Create your own admin login

1. **Authentication > Users > Add user > Create new user**.
2. Enter your email and a long password (three or four random words works well).
   Tick **Auto Confirm User**. Click **Create user**.
3. Go back to **SQL Editor > New query**, paste this with your own email, and
   click **Run**:

   ```sql
   insert into public.admins (user_id, email)
   select id, email from auth.users where email = 'you@example.com';
   ```

   It should say "Success". (This is the step that actually makes you an admin.)

### 6.5 Tell the website where the database is

1. In Supabase click **Connect** at the top of the page (or go to
   **Project Settings > API Keys**). You need two things:
   - the **Project URL**, which looks like `https://abcdefghijklm.supabase.co`
   - the **Publishable key**, which starts with `sb_publishable_`
2. In VS Code open `js/config.js` and paste them between the quotes:

   ```js
   window.YLN_CONFIG = {
     supabaseUrl: 'https://abcdefghijklm.supabase.co',
     supabaseKey: 'sb_publishable_xxxxxxxxxxxxxxxxxxxxxxxx',
   };
   ```

3. Save, then publish the change (section 5.3).

**Never** paste a key that starts with `sb_secret_`, or one labelled
`service_role`, anywhere in this project. Those keys bypass every security rule.
The publishable key is designed to be public, so it is fine in this file.

### 6.6 Check it worked

1. Open your site's admin area: <https://bri-git-te.github.io/your-legal-navigator/admin/>.
   You should now see a sign-in form and no yellow "Demo mode" banner.
2. Sign in with the email and password from step 6.4.
3. The list is empty. Click **Add the sample guide**, open it, and click
   **Publish**.
4. Open the home page. The guide should be listed.

---

## 7. Adding and removing admins

Admins can only be added or removed in the Supabase dashboard, never from the
website. That is deliberate: even a signed-in admin cannot give someone else
access by mistake, and an attacker has nothing to aim at.

**Add an admin**

1. **Authentication > Users > Add user > Create new user** (tick Auto Confirm User).
2. **SQL Editor**, run (with their email):

   ```sql
   insert into public.admins (user_id, email)
   select id, email from auth.users where email = 'new.person@example.com';
   ```

3. Send them their password by a safe route and ask them to keep it in a
   password manager.

**Remove an admin**

```sql
delete from public.admins where email = 'former.person@example.com';
```

Then delete their login under **Authentication > Users** as well.

**See who the admins are**

```sql
select email, added_at from public.admins;
```

---

## 8. Backups

The free Supabase plan does not keep automatic backups for you, so keep your own:

1. In the admin area click **Export all (backup)**. A file such as
   `guides-backup-2026-12-30.json` is downloaded.
2. Keep it somewhere safe. Do this whenever you have made changes you would
   not want to redo.

To restore, click **Import** and choose the file. Imported guides arrive as
drafts, so nothing goes live until you check and publish them.

---

## 9. Security: what protects the site

- **The database decides who can do what, not the web pages.** The rules in
  `supabase/schema.sql` ("Row Level Security") say: anyone can read published
  guides; only people on the admin list can read drafts or change anything;
  nobody can change the admin list from the website. Someone who bypassed the
  admin pages completely would still be refused by the database.
- **Only a public key is in the code.** No password or secret key is stored in
  this project.
- **Visitor answers stay in the visitor's browser** and are forgotten when the
  tab is closed.
- **A strict Content Security Policy** on every page means the browser will
  only run this site's own scripts and will only talk to this site and to
  Supabase.
- **Guide text is always treated as text**, never as code, so a guide cannot
  inject a script into the page. Links are limited to web, email and phone links.
- **Admin sign-in lasts only while the tab is open.**
- **Nothing is loaded from other websites**: the fonts and the Supabase library
  are stored in this folder.

How this was tested: the database script was run against a real Postgres
database behind PostgREST (the same software Supabase uses for its data API),
with a stand-in for Supabase's sign-in service. Signing in, saving, publishing
and unpublishing worked, and 18 attempts to read drafts, change guides or
change the admin list without permission were all refused. It has **not** been
run against a live Supabase project, so follow section 6.6 to check yours.

Sensible extra steps for you:

- Use a long, unique password for each admin and for your Supabase and GitHub
  accounts, and turn on two-step sign-in for Supabase and GitHub.
- Re-read `privacy.html` and add who runs the site and how to contact you.
- Remove admins as soon as they no longer need access.

---

## 10. Changing the look and the wording

- **Colours, fonts and spacing** are listed at the top of `css/base.css`.
  Change a value there and it changes everywhere.
- **Site name:** search all files for `Your Legal Navigator`
  (**Ctrl+Shift+F** in VS Code) and replace it.
- **Home page introduction:** edit the text in `index.html`.
- **Privacy page:** edit `privacy.html`.

If you rename the repository or move to your own web address, open `404.html`
and change the `/your-legal-navigator/` paths in it to match.

---

## 11. Not built yet: email steps

Email steps were deliberately left for a later stage. When you are ready, the
plan is:

- add an **Email** step type to `js/flow-engine.js` and the editor;
- add one small **Supabase Edge Function** (free plan) that sends the email
  through a free-tier email service such as Resend or Brevo. The email
  service's secret key lives in Supabase, never in this website;
- add rate limits and fixed, admin-written templates so the function cannot
  be used to send spam.

This is the one part that cannot be done safely from the browser alone, because
sending email needs a secret key.

---

## 12. If something goes wrong

| What you see | What to do |
|---|---|
| Yellow "Demo mode" banner on the live site | `js/config.js` is empty or the change has not been published yet (section 5.3). |
| "That email and password were not recognised" | Check the user exists under Authentication > Users and was created with Auto Confirm User ticked. |
| "This account is not an admin" | Run the `insert into public.admins …` line from section 6.4 for that email. |
| "The guides could not be loaded" on the home page | Check the address and key in `js/config.js`. Then open the Supabase dashboard: if the project says **Paused**, click **Restore**. |
| "You do not have permission to do that" | Sign out and in again. If it persists, re-run `supabase/schema.sql` (it is safe to run again). |
| The site shows an old version | Wait a minute, then press **Ctrl+F5** to reload without the saved copy. |
| GitHub emails to say a scheduled workflow was disabled | Open the repository on GitHub > Actions > Keep Supabase awake > Enable workflow. |

Free Supabase projects are paused after about a week with very little activity.
The daily job in `.github/workflows/` is there to prevent that, but if the
project is ever paused, **Restore** in the dashboard brings it back with your
data intact.

---

## 13. Credits and licences

- [supabase-js](https://github.com/supabase/supabase-js) 2.109.0 – MIT licence
  (`js/vendor/supabase.js`).
- [Public Sans](https://github.com/uswds/public-sans) and
  [Source Serif 4](https://github.com/adobe-fonts/source-serif) – SIL Open Font
  Licence 1.1 (`fonts/`).
- Sample guide content is based on GOV.UK, the Civil Procedure Rules,
  legislation.gov.uk, mygov.scot and nidirect. The exact pages are listed at the
  top of `data/sample-flows.js`.
