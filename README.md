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
8. [History: who changed what](#8-history-who-changed-what)
9. [Sources for each step](#9-sources-for-each-step)
10. [The AI assistant](#10-the-ai-assistant)
11. [Backups](#11-backups)
12. [Security: what protects the site](#12-security-what-protects-the-site)
13. [Changing the look and the wording](#13-changing-the-look-and-the-wording)
14. [Not built yet: email steps](#14-not-built-yet-email-steps)
15. [If something goes wrong](#15-if-something-goes-wrong)
16. [Credits and licences](#16-credits-and-licences)

---

## 1. How it works in one picture

```
  Visitor's browser                         Admin's browser
  ┌───────────────────┐                     ┌────────────────────┐
  │ index.html        │                     │ admin/index.html   │
  │ flow.html         │                     │ admin/editor.html  │
  └─────────┬─────────┘                     └─────────┬──────────┘
            │ reads published guides                  │ signs in, then saves
            │ (no sign-in once the site is public)    │ and publishes guides
            ▼                                         ▼
  ┌──────────────────────────────────────────────────────────────┐
  │ Supabase (free plan): a Postgres database + sign-in          │
  │   published_flows  – anyone can read, once the site is public│
  │   site_settings    – the private/public switch (section 6.7) │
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
js/auth.js              Signing in, shared by the admin area and the private preview
js/gate.js              Private preview: asks visitors to sign in while the site is private
js/home.js              Runs index.html
js/flow-page.js         Runs flow.html
js/admin-store.js       Save, publish, delete, history (demo mode or database)
js/admin-common.js      Shared admin pieces: sign-in check, pop-ups, messages
js/admin-list.js        Runs admin/index.html
js/admin-visibility.js  The "Who can see the site" box (the private/public switch)
js/admin-editor.js      Runs admin/editor.html (toolbar, forms, undo, save)
js/admin-history.js     The History panel: who changed what, preview, restore
js/admin-ai.js          The AI assistant panel and the "Suggest wording" helper
js/flow-canvas.js       The canvas: drag boxes, draw arrows, zoom
js/flow-map.js          The simple read-only map shown on phones
js/vendor/supabase.js   Supabase's own library (not ours – do not edit)

data/sample-flows.js    The sample small claims guide
fonts/                  The two fonts, stored here so nothing loads from elsewhere
supabase/schema.sql     Sets up the database tables, the history and the security rules
supabase/security-check.sql
                        A health check for the live database: paste it into Supabase
                        and it reports PASS or FAIL for every rule (section 12)
supabase/functions/ai-assistant/index.ts
                        The AI assistant. It runs inside Supabase, not in the
                        website, so the AI key stays secret (section 10)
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
- **Publish** asks you to tick "I have checked this guide against its sources"
  and lets you add a short note. Both are kept in the history (section 8).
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

This matters: while the site is private (section 6.7), anyone with an account
can look at it. With sign-ups off, the only accounts are the ones you create.
(Changing anything still needs the admin list, whatever this setting says.)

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
4. Click **View site** at the top. The guide should be listed, under a dark
   "Private preview" bar. A new database starts **private**: nobody can see the
   site without signing in until you decide it is ready (section 6.7).

### 6.7 Keep the site private while you build it

The box **Who can see the site**, at the top of the admin area, is one switch
for the whole visitor-facing site.

| | Private (how a new site starts) | Public |
|---|---|---|
| Someone who has not signed in | Sees a sign-in screen on every page. The database gives them no guides at all | Sees the site and every published guide |
| Someone who has signed in | Sees the site exactly as the public will, under a "Private preview" bar | Sees the site as normal |

**Looking at the private site.** In the admin area click **View site** (or
**View live** next to a guide). It opens in a new tab, already signed in. If
you open the site's address yourself in a fresh tab, sign in there with the
same email and password. You stay signed in until you close the tab.

**Letting someone else look.** Create an account for them in Supabase:
**Authentication > Users > Add user > Create new user**, tick **Auto Confirm
User**. Stop there and they can look at the site but cannot change anything.
To let them build guides as well, also add them to the admin list (section 7).
To take access away, delete the user under **Authentication > Users**.

**Going public.** When the site is ready:

1. In the admin area, check that every guide marked **Published** is one you
   want the world to see. Unpublish any that are not ready.
2. In **Who can see the site** click **Make the site public…**, tick the box
   and confirm. It takes effect at once.
3. Open the site in a private/incognito window to see it as a stranger does.

**Make the site private…** switches back just as quickly. Nothing is deleted
or unpublished either way, and every change of the switch is written to the
activity log with who did it and when.

**What private does and does not cover.**

- The lock is in the database, not in the web pages. While the site is
  private, the database refuses to give published guides to anyone who has not
  signed in, even if they bypass the sign-in screen.
- GitHub Pages on the free plan needs a public repository, so the **code** of
  the site can still be read on GitHub by anyone who goes looking: the page
  layout, the wording on the home and privacy pages, and the sample guide in
  `data/sample-flows.js`. Your own guides are not in the code. They live only
  in the database.
- Search engines are asked not to list the site while it is private.

**If your site was already live before this feature:** in Supabase open **SQL
Editor > New query**, paste the whole of the new `supabase/schema.sql` and
click **Run**. The site becomes private the moment it finishes. Then publish
the new website files (section 5.3) so that the pages show the sign-in screen.
In the short gap between the two, visitors see an empty list of guides.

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

## 8. History: who changed what

Every time a guide is created, saved, published, unpublished or deleted, the
database writes an entry with **who** did it (their sign-in email), **when**,
and a **full copy of the guide as it was at that moment**. It also writes an
entry each time the whole site is made private or public (section 6.7).

You can see it in two places:

- **In the editor: History** (toolbar, or the list on the left). Every version
  of that guide, newest first. For each one you can:
  - **What changed**: a plain list of the differences from the version before.
  - **Preview**: try that version as a visitor would have seen it.
  - **Restore**: load that version into the editor. Nothing is overwritten:
    it arrives as an unsaved change, and when you save it becomes a new
    version with the note "Restored version 3 from …".
- **On the "Guides" page: Activity log.** Everything that has happened to
  every guide, including deleted ones. **Download as a spreadsheet file**
  gives you the complete log to keep or to hand to someone else.

The Guides page also shows, for each guide, who created it, who last changed
it and who published it.

What makes it a trail you can rely on:

- The **database** writes the entries, not the web page, so nobody can skip
  them or sign them with someone else's name.
- Entries **cannot be edited or deleted** from the website, not even by an admin.
- The history is kept when a guide is deleted.
- A published entry holds the exact copy visitors were shown, the tick
  ("Sources confirmed") and any note the person wrote.
- Saves made after accepting something from the AI assistant are marked
  **AI-assisted**.

Three honest limits:

1. It proves which **account** did something. Give every person their own
   login (section 7). A shared login cannot tell you who was at the keyboard.
2. The **owner of the Supabase project** can do anything from the Supabase
   dashboard, including to this history. Changes made there to a guide are
   still logged, labelled "Directly in the database", but an owner who set
   out to alter the record could. Keep the Supabase account to one or two
   trusted people, with two-step sign-in. For an extra safeguard, download
   the activity log now and then and keep the file somewhere else.
3. Guides that existed before you switched the history on start with one
   entry called "Starting point".

**Switching it on if your site is already live:** open the Supabase dashboard >
**SQL Editor** > **New query**, paste the whole of `supabase/schema.sql`, click
**Run**. It is safe to run again: it keeps your guides, your admins and any
history, and only adds what is missing. Do this before you publish the new
website files, otherwise the admin area will say it cannot save.

---

## 9. Sources for each step

Each step has a **Sources** section at the bottom of its form: the name of the
page or law, its web address (must start with `https://`), optionally the exact
passage relied on, and a tick for "I have read this source and it supports
this step". A step that states no law (for example, one that only asks for a
name) can be marked "does not need a source".

- **Only admins see sources.** They are removed from the copy that visitors
  receive: the database strips them when a guide is published, so they are
  not in the page or in the data a visitor's browser downloads.
- On the canvas each box carries a small tab: "2 sources", or a dashed
  "No source".
- **Checks** lists steps with no source, sources nobody has ticked, and
  passages the AI assistant quoted that were not found on the page.
- Missing sources **do not stop you publishing**, but the publish box tells you
  what is missing and asks you to tick that you have checked the guide. The
  tick is recorded in the history with your name.

The sample small claims guide comes without sources, so that you can see what
"No source" looks like and add your own.

---

## 10. The AI assistant

An optional helper for admins. It can:

- **Draft a full guide** from a topic and a list of official pages.
- **Suggest wording** for one step (the box at the bottom of each step's form).
- **Review this guide**: compare it with the official pages and list possible
  problems, most serious first.

It is told to work with the care of an experienced solicitor, but **it is a
drafting aid, not a lawyer**. It can be wrong. It cannot confirm that a guide
is legally correct, and nothing it produces is saved or published until a
person chooses to. Whoever publishes the guide is responsible for it.

### 10.1 How it stays honest

1. You fill in the **briefing** (AI assistant panel): the topic, which part of
   the UK, who it is for, and up to 8 **trusted pages**.
2. The assistant may read **only official sites**: GOV.UK (including
   legislation.gov.uk), judiciary.uk, parliament.uk, gov.scot, mygov.scot,
   scotcourts.gov.uk, nidirect.gov.uk, justice-ni.gov.uk, Citizens Advice,
   Advicenow, Acas, Shelter, MoneyHelper, National Debtline, the Law Society,
   the Law Society of Scotland, the SRA and the ICO. Any other address is
   refused. If you give fewer than three pages for England and Wales or the
   whole UK, it also looks for matching pages on GOV.UK and shows you which
   ones it found. For Scotland and Northern Ireland you must add the pages
   yourself.
3. The AI is given the text of those pages and told to use nothing else for
   any figure, deadline, fee or form name, and to quote the passage it relied
   on for each step.
4. **Every quoted passage is then checked by the program, not by the AI.** Each
   source the AI adds is labelled "Passage found on the page" or "Passage NOT
   found on the page". A source that points at a page that was never read
   blocks publishing until you remove or replace it.
5. Anything the pages did not cover is listed under "Not covered by the
   sources" for you to check yourself.
6. AI sources arrive **unticked**. You still have to read each one.

### 10.2 What it costs and what leaves your site

- It uses Google's Gemini on the **free plan**, and Supabase's free allowance
  of [500,000 function calls a month](https://supabase.com/docs/guides/functions/pricing).
  No card is needed for either.
- The free plan limits how many requests you can make per minute and per day
  ([Google's rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)).
  If you hit the limit the assistant says so; wait a minute and try again.
- **What is sent to Google:** the briefing, the guide you are editing, and the
  text of the official pages. **Never** anything a visitor typed, and never
  your password.
- On the free plan Google may use what is sent to improve its products
  ([Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing),
  [terms](https://ai.google.dev/gemini-api/terms)). Guides are meant to be
  public, so this is usually fine, but **do not put private or personal
  details in the briefing notes**. The paid plan does not use your content in
  that way, if you ever need that.
- The free plan cannot search the live web, which is why the assistant works
  from the pages you give it.

### 10.3 Set up the AI assistant

You need the database connected first (section 6) and the new
`supabase/schema.sql` run once (section 8). Then:

**A. Get a free key from Google**

1. Go to <https://aistudio.google.com/apikey> and sign in with a Google account.
2. Click **Create API key**. Copy the key. Treat it like a password: do not
   paste it into any file in this folder, and do not email it.

**B. Put the assistant into Supabase**

1. Open your project in the Supabase dashboard and click **Edge Functions** in
   the left menu.
2. Click **Deploy a new function** and choose **Via Editor**.
3. Name it exactly `ai-assistant`.
4. In VS Code open `supabase/functions/ai-assistant/index.ts`, select everything
   (**Ctrl+A**), copy (**Ctrl+C**). In the Supabase editor delete the example
   code and paste yours (**Ctrl+V**).
5. Click **Deploy function**.

**C. Give it the key**

1. Still under **Edge Functions**, open **Secrets**.
2. Add a secret with the name `GEMINI_API_KEY` and paste the key as its value.
   Save.

**D. Try it**

1. Sign in to the admin area, open a guide, click **AI assistant**.
2. Fill in **Topic**, add one official page, and click **Review this guide**.
   An answer within a minute or so means it is working.

Optional secrets (same place as the key):

| Name | What it does |
|---|---|
| `GEMINI_MODEL` | Use a different Google model. Only needed if Google retires the one named near the top of `index.ts`. |
| `AI_ALLOWED_SITES` | Extra sites the assistant may read, separated by commas, for example `example.org.uk,another.org.uk`. Add only sites you would trust as a source of law. |

If you change `index.ts` later, repeat step B (open the function, paste the
new code, deploy). Publishing the website on GitHub does not update it.

### 10.4 If the assistant does not work

| What you see | What to do |
|---|---|
| "The AI assistant has not been set up yet" | The function is missing or has a different name. Repeat step B; the name must be `ai-assistant`. |
| "Invalid JWT" or "Missing authorization header" | In Supabase open Edge Functions > `ai-assistant` > Details (or Settings) and switch **Verify JWT** off, then save. The function does its own, stricter check: it only answers people on the admin list. |
| "Only admins can use the AI assistant" | Sign out and in again. If it persists, check the account is on the admin list (section 7). |
| "The AI key has not been added yet" / "Google did not accept the AI key" | Repeat step C. Check there are no spaces before or after the key. |
| "Google did not recognise the AI model name" | Google has retired the model. Add a `GEMINI_MODEL` secret with a current model name from [Google's model list](https://ai.google.dev/gemini-api/docs/models). |
| "The free AI allowance is used up for the moment" | Wait a minute. If it happens every time, you have reached the daily limit: try again tomorrow. |
| "None of the source pages could be read" | Check the addresses in the briefing start with `https://` and are on the list in 10.1. |
| "The AI took too long to answer" | Try again with fewer pages or a narrower topic. |

To see what happened inside the function: Edge Functions > `ai-assistant` >
**Logs**.

---

## 11. Backups

The free Supabase plan does not keep automatic backups for you, so keep your own:

1. In the admin area click **Export all (backup)**. A file such as
   `guides-backup-2026-12-30.json` is downloaded.
2. Keep it somewhere safe. Do this whenever you have made changes you would
   not want to redo.

The backup holds the guides as they are now, including their sources. It does
not hold the history: for that, use **Download as a spreadsheet file** under
the activity log (section 8).

To restore, click **Import** and choose the file. Imported guides arrive as
drafts, so nothing goes live until you check and publish them.

---

## 12. Security: what protects the site

- **The database decides who can do what, not the web pages.** The rules in
  `supabase/schema.sql` ("Row Level Security") say: published guides can be
  read by anyone while the site is public, and only by people who have signed
  in while it is private (section 6.7); only people on the admin list can read
  drafts, change anything or flip the private/public switch; nobody can change
  the admin list from the website. Someone who bypassed the web pages
  completely would still be refused by the database.
- **Only a public key is in the code.** No password or secret key is stored in
  this project.
- **Visitor answers stay in the visitor's browser** and are forgotten when the
  tab is closed.
- **A strict Content Security Policy** on every page means the browser will
  only run this site's own scripts and will only talk to this site and to
  Supabase.
- **Guide text is always treated as text**, never as code, so a guide cannot
  inject a script into the page. Links are limited to web, email and phone links.
- **Signing in lasts only while the tab is open**, for admins and for people
  previewing a private site.
- **Ordinary visitors never load the sign-in code.** On a public site the
  pages make one very small extra request to ask whether the site is private,
  at the same time as they fetch the guides.
- **Nothing is loaded from other websites**: the fonts and the Supabase library
  are stored in this folder.
- **The history cannot be rewritten from the website.** The database writes
  it, stamps it with the signed-in person, and refuses edits and deletions
  (section 8).
- **Sources and the AI briefing never reach visitors.** The database removes
  them when a guide is published.
- **The AI key is not in the website.** It is stored as a secret inside
  Supabase. The assistant answers only signed-in admins, reads only the
  official sites listed in section 10.1, and treats everything on those pages
  as text to work on, never as instructions.

How this was tested: the database script was run against a real Postgres
database behind PostgREST (the same software Supabase uses for its data API),
with a stand-in for Supabase's sign-in service. Signing in, saving, publishing
and unpublishing worked, and 18 attempts to read drafts, change guides or
change the admin list without permission were all refused. It has **not** been
run against a live Supabase project, so follow section 6.6 and run the
security check below to check yours.

The history and sources were tested the same way (who is recorded, version
numbers, restoring, attempts to forge, edit or delete entries, and that
published copies contain no sources). The AI assistant was tested by running
the real function with real GOV.UK, legislation.gov.uk and Citizens Advice
pages, but with a **stand-in for Google's AI**, because no Google key was
available during the build. So the sign-in check, the list of allowed sites,
the passage checking and the error messages are tested; the quality of
Gemini's own writing, and the connection to Google from your Supabase project,
are not. Step D in section 10.3 is your check for that.

The private preview was tested the same way: in a real browser, with the site
private and then public, as a stranger, as a signed-in person who is not an
admin, and as an admin (43 checks), including going straight to the database
without the web pages. It has **not** been run against your live Supabase
project. The security check below is how you confirm it there.

### Check your live database

`supabase/security-check.sql` compares what is really set up in your Supabase
project with what `schema.sql` intends, and tries the things a stranger or a
non-admin might try, with the site private and with it public.

1. Supabase dashboard > **SQL Editor** > **New query**.
2. Paste the whole of `supabase/security-check.sql` and click **Run**.
3. Read the table. The first line is the summary. **PASS** is as intended,
   **FAIL** needs attention, and the **INFO** lines at the bottom are for you
   to read: whether the site is private or public right now, who is an admin,
   and which other accounts can sign in.

It creates nothing and changes nothing: every attempt is undone, whether it
was refused or not. Run it after every change to `schema.sql`. If anything
says FAIL, run the whole of `schema.sql` again and then the check again.

Sensible extra steps for you:

- Use a long, unique password for each admin and for your Supabase and GitHub
  accounts, and turn on two-step sign-in for Supabase and GitHub.
- Re-read `privacy.html` and add who runs the site and how to contact you.
- Remove admins as soon as they no longer need access, and delete preview
  accounts once the site is public.

---

## 13. Changing the look and the wording

- **Colours, fonts and spacing** are listed at the top of `css/base.css`.
  Change a value there and it changes everywhere.
- **Site name:** search all files for `Your Legal Navigator`
  (**Ctrl+Shift+F** in VS Code) and replace it.
- **Home page introduction:** edit the text in `index.html`.
- **Privacy page:** edit `privacy.html`.

If you rename the repository or move to your own web address, open `404.html`
and change the `/your-legal-navigator/` paths in it to match.

---

## 14. Not built yet: email steps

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

## 15. If something goes wrong

| What you see | What to do |
|---|---|
| Yellow "Demo mode" banner on the live site | `js/config.js` is empty or the change has not been published yet (section 5.3). |
| "That email and password were not recognised" | Check the user exists under Authentication > Users and was created with Auto Confirm User ticked. |
| "This account is not an admin" | Run the `insert into public.admins …` line from section 6.4 for that email. |
| The site shows "Sign in to preview" | The site is private (section 6.7). Sign in, or make it public from the admin area. |
| The home page says "No guides yet" but guides are published | The database is private but the new website files are not live yet. Publish them (section 5.3) and reload with **Ctrl+F5**. |
| "Who can see the site" says to run the new `schema.sql` | Do that (last paragraph of section 6.7), then reload the admin page. |
| "The guides could not be loaded" on the home page | Check the address and key in `js/config.js`. Then open the Supabase dashboard: if the project says **Paused**, click **Restore**. |
| "You do not have permission to do that" | Sign out and in again. If it persists, re-run `supabase/schema.sql` (it is safe to run again). |
| "The activity log could not be loaded", or saving fails after an update | Run the new `supabase/schema.sql` once (section 8). |
| The AI assistant shows an error | See section 10.4. |
| The site shows an old version | Wait a minute, then press **Ctrl+F5** to reload without the saved copy. |
| GitHub emails to say a scheduled workflow was disabled | Open the repository on GitHub > Actions > Keep Supabase awake > Enable workflow. |

Free Supabase projects are paused after about a week with very little activity.
The daily job in `.github/workflows/` is there to prevent that, but if the
project is ever paused, **Restore** in the dashboard brings it back with your
data intact.

---

## 16. Credits and licences

- [supabase-js](https://github.com/supabase/supabase-js) 2.109.0 – MIT licence
  (`js/vendor/supabase.js`).
- [Public Sans](https://github.com/uswds/public-sans) and
  [Source Serif 4](https://github.com/adobe-fonts/source-serif) – SIL Open Font
  Licence 1.1 (`fonts/`).
- Sample guide content is based on GOV.UK, the Civil Procedure Rules,
  legislation.gov.uk, mygov.scot and nidirect. The exact pages are listed at the
  top of `data/sample-flows.js`.
