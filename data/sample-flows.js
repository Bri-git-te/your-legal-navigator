/* ==========================================================================
   sample-flows.js  –  the sample guide that ships with the site

   When is this file used?
     - DEMO MODE (no database connected): visitors see this guide, and the
       admin area starts with it.
     - With a database: the admin area offers an "Add the sample guide"
       button when your list of guides is empty.

   IMPORTANT: this is SAMPLE CONTENT. It was checked against official
   sources in December 2026 (listed below), but law and court processes
   change. Have it reviewed before you rely on it, and re-check it regularly.

   Sources used:
     - Small claims track up to £10,000 (England and Wales):
       https://www.gov.uk/government/publications/small-claims-track-fast-track-and-multi-track-ex305-and-ex306
     - Compulsory free mediation for claims of £10,000 or less:
       https://www.gov.uk/make-court-claim-for-money/mediation
     - Letter before claim and 14 days to reply in a straightforward case:
       https://www.justice.gov.uk/courts/procedure-rules/civil/rules/pd_pre-action_conduct
     - Six-year time limit for claims about contracts (England and Wales):
       https://www.legislation.gov.uk/ukpga/1980/58/section/5
     - Scotland, simple procedure for £5,000 or less:
       https://www.mygov.scot/court-claim-money
     - Northern Ireland, small claims of £5,000 or less:
       https://www.nidirect.gov.uk/articles/small-claims-process

   You normally edit guides in the admin area, not here.
   ========================================================================== */

window.YLN_SAMPLE_FLOWS = [
  {
    slug: 'small-claims',
    title: 'Claiming money you are owed (small claims)',
    summary: 'Check whether the small claims process fits your situation, and prepare a letter to send before you go to court.',
    definition: {
      start: 'intro',
      steps: [
        {
          id: 'intro',
          type: 'info',
          title: 'Before you start',
          body:
            'This guide helps you work out whether you can use the small claims process to get back money you are owed, and what to do first.\n\n' +
            '- It takes about 5 minutes.\n' +
            '- You will be asked a few questions. Your answers decide which steps you see.\n' +
            '- If it fits your situation, the guide will help you write a letter to send before you make a claim.\n\n' +
            'This is general information, not legal advice. Your answers stay in your own browser and are not sent to us.',
          next: 'where',
        },
        {
          id: 'where',
          type: 'question',
          title: 'Which part of the UK is your dispute in?',
          body: '',
          hint: 'This is usually where the person or business you want to claim from is based. The courts work differently in each part of the UK.',
          answerKey: 'location',
          answerType: 'choice',
          required: true,
          next: '',
          options: [
            { label: 'England or Wales', value: 'england_wales', next: 'claim_type' },
            { label: 'Scotland', value: 'scotland', next: 'out_scotland' },
            { label: 'Northern Ireland', value: 'northern_ireland', next: 'out_ni' },
          ],
        },
        {
          id: 'claim_type',
          type: 'question',
          title: 'What is your claim about?',
          body: '',
          hint: 'Choose the closest match.',
          answerKey: 'claim_type',
          answerType: 'choice',
          required: true,
          next: '',
          options: [
            { label: 'Money I am owed, such as an unpaid invoice, a loan or a deposit', value: 'money_owed', next: 'amount' },
            { label: 'Faulty goods or poor service', value: 'goods_services', next: 'amount' },
            { label: 'An injury', value: 'injury', next: 'out_other_type' },
            { label: 'Repairs my landlord has not done', value: 'housing', next: 'out_other_type' },
            { label: 'Something else', value: 'other', next: 'out_other_type' },
          ],
        },
        {
          id: 'amount',
          type: 'question',
          title: 'How much do you want to claim?',
          body: '',
          hint: 'Enter the total in pounds. A close estimate is fine for now.',
          answerKey: 'amount',
          answerType: 'money',
          required: true,
          next: 'check_amount',
          options: [],
        },
        {
          id: 'check_amount',
          type: 'branch',
          title: 'Is the amount over the small claims limit?',
          rules: [{ answerKey: 'amount', op: 'more_than', value: '10000', next: 'out_over_limit' }],
          otherwise: 'when',
        },
        {
          id: 'when',
          type: 'question',
          title: 'When did the problem happen?',
          body: '',
          hint: 'For example, the date a payment was due, or the date you found out something was wrong.',
          answerKey: 'when',
          answerType: 'choice',
          required: true,
          next: '',
          options: [
            { label: 'Less than 5 years ago', value: 'under_5_years', next: 'letter_sent' },
            { label: 'Between 5 and 6 years ago', value: '5_to_6_years', next: 'out_time_limit' },
            { label: 'More than 6 years ago', value: 'over_6_years', next: 'out_time_limit' },
          ],
        },
        {
          id: 'letter_sent',
          type: 'question',
          title: 'Have you already written to the other side to say you may go to court?',
          body: 'Courts expect you to try to sort things out first. This normally means sending a clear letter, often called a "letter before claim", and giving the other side time to reply.',
          hint: '',
          answerKey: 'letter_sent',
          answerType: 'choice',
          required: true,
          next: '',
          options: [
            { label: 'Yes, and they have not paid or we could not agree', value: 'yes', next: 'expect' },
            { label: 'No, not yet', value: 'no', next: 'letter' },
          ],
        },
        {
          id: 'letter',
          type: 'document',
          title: 'Write your letter before claim',
          body:
            'Fill in the details below and we will put them into a letter for you to check, print or download.\n\n' +
            'Keep a copy of the letter and a note of the date you send it.\n\n' +
            'If you are a business claiming a debt from an individual, a stricter process applies and this letter is not suitable. See the [pre-action protocols](https://www.justice.gov.uk/courts/procedure-rules/civil/protocol) or get advice first.',
          fields: [
            { key: 'your_name', label: 'Your full name', type: 'text', required: true, hint: '' },
            { key: 'your_address', label: 'Your address', type: 'longtext', required: true, hint: '' },
            { key: 'their_name', label: 'Name of the person or business you are writing to', type: 'text', required: true, hint: '' },
            { key: 'their_address', label: 'Their address', type: 'longtext', required: true, hint: '' },
            {
              key: 'what_happened',
              label: 'What happened',
              type: 'longtext',
              required: true,
              hint: 'A short summary in date order: what was agreed, what went wrong, and what you have done about it so far.',
            },
            {
              key: 'how_calculated',
              label: 'How the amount is made up',
              type: 'longtext',
              required: true,
              hint: 'For example: Invoice 104 dated 3 March for £800, plus invoice 109 dated 2 April for £450.',
            },
            {
              key: 'documents',
              label: 'Documents you will send with the letter',
              type: 'longtext',
              required: true,
              hint: 'For example: copies of the invoice, emails and photos. Write "None" if you have none.',
            },
            {
              key: 'reply_by',
              label: 'Date you want a reply by',
              type: 'date',
              required: true,
              hint: 'Give a reasonable time. 14 days from the date you send the letter is usual for a straightforward case.',
            },
          ],
          documentTitle: 'Letter before claim',
          template:
            '{{your_name}}\n' +
            '{{your_address}}\n\n' +
            '{{today}}\n\n' +
            '{{their_name}}\n' +
            '{{their_address}}\n\n' +
            'Dear {{their_name}},\n\n' +
            'LETTER BEFORE CLAIM\n\n' +
            'I am writing to ask you to pay {{amount}}, which I believe you owe me.\n\n' +
            'What happened\n' +
            '{{what_happened}}\n\n' +
            'How the amount is made up\n' +
            '{{how_calculated}}\n\n' +
            'Documents enclosed\n' +
            '{{documents}}\n\n' +
            'What I am asking you to do\n' +
            'Please pay {{amount}}, or send me your full written reply, by {{reply_by}}.\n\n' +
            'I would prefer to settle this without going to court. I am willing to discuss it with you, or to try mediation. If you would like to do either, please tell me in your reply.\n\n' +
            'If I do not receive payment or a satisfactory reply by {{reply_by}}, I intend to start a court claim without writing to you again. A court claim may add court fees and interest to the amount I am asking for.\n\n' +
            'I draw your attention to the Practice Direction on Pre-Action Conduct, which sets out what the court expects from both of us before a claim is started.\n\n' +
            'Yours sincerely,\n\n\n' +
            '{{your_name}}',
          next: 'expect',
        },
        {
          id: 'expect',
          type: 'info',
          title: 'What to expect if you make a claim',
          body:
            'If the other side does not pay or reply in time, you can start a court claim. Here is what usually happens.\n\n' +
            '- **You pay a court fee.** The fee depends on the amount you claim. You may be able to get help with the fee if you have a low income or receive certain benefits.\n' +
            '- **The other side can pay, admit the claim, or defend it.**\n' +
            '- **Mediation comes first.** If the claim is defended and is for £10,000 or less, you will be told you must attend a free telephone mediation appointment arranged by the court.\n' +
            '- **A hearing is the last step.** If mediation does not settle it, a judge decides. Small claims hearings are less formal than other court hearings.\n\n' +
            'Winning a claim does not guarantee payment. Think about whether the other side is able to pay before you spend money on a claim.',
          next: 'out_claim',
        },
        {
          id: 'out_claim',
          type: 'outcome',
          title: 'You may be able to use the small claims process',
          body:
            'Based on your answers, your claim for {{amount}} looks like one that can be made as a money claim in England and Wales, and is within the usual £10,000 small claims limit.\n\n' +
            'Your next steps:\n\n' +
            '- Send your letter before claim, if you have not already, and wait for the reply date to pass.\n' +
            '- Gather your evidence: contracts, invoices, receipts, messages and photos.\n' +
            '- If it is still not settled, make your claim online or by post using the official service below.\n\n' +
            'This is general information, not legal advice. If you are unsure, speak to an adviser before you make a claim.',
          links: [
            { label: 'Make a court claim for money (GOV.UK)', url: 'https://www.gov.uk/make-court-claim-for-money' },
            { label: 'Get help paying court fees (GOV.UK)', url: 'https://www.gov.uk/get-help-with-court-fees' },
            { label: 'How mediation works for money claims (GOV.UK)', url: 'https://www.gov.uk/make-court-claim-for-money/mediation' },
            { label: 'Making a small claim (Citizens Advice)', url: 'https://www.citizensadvice.org.uk/law-and-courts/legal-system/small-claims/making-a-small-claim/' },
          ],
        },
        {
          id: 'out_over_limit',
          type: 'outcome',
          title: 'Your claim is above the usual small claims limit',
          body:
            'You told us you want to claim {{amount}}. In England and Wales the small claims process is generally for claims of up to £10,000.\n\n' +
            'You can still make a court claim for a larger amount, but the process is more formal and the costs and risks are higher. For example, if you lose you may have to pay some of the other side\'s legal costs.\n\n' +
            'We recommend getting legal advice before you go further.',
          links: [
            { label: 'Find legal advice and information (GOV.UK)', url: 'https://www.gov.uk/find-legal-advice' },
            { label: 'Make a court claim for money (GOV.UK)', url: 'https://www.gov.uk/make-court-claim-for-money' },
            { label: 'Advicenow: help with going to court', url: 'https://www.advicenow.org.uk/' },
          ],
        },
        {
          id: 'out_time_limit',
          type: 'outcome',
          title: 'Check the time limit before you go further',
          body:
            'There are legal time limits for starting a court claim. In England and Wales the limit for many claims about a contract, such as an unpaid invoice, is 6 years. Some claims have shorter limits, and working out the exact date the clock started can be complicated.\n\n' +
            'Because your problem happened some time ago, you could be close to the limit or past it. If you are past it, the other side can ask the court to reject your claim.\n\n' +
            'Please get advice as soon as you can, and before you spend money on a claim.',
          links: [
            { label: 'Find legal advice and information (GOV.UK)', url: 'https://www.gov.uk/find-legal-advice' },
            { label: 'Making a small claim (Citizens Advice)', url: 'https://www.citizensadvice.org.uk/law-and-courts/legal-system/small-claims/making-a-small-claim/' },
          ],
        },
        {
          id: 'out_other_type',
          type: 'outcome',
          title: 'This guide does not cover your type of claim',
          body:
            'This guide is for straightforward money claims, such as unpaid invoices, loans, deposits, faulty goods and poor service.\n\n' +
            'Other claims, including injury claims and claims about repairs to a rented home, have their own rules, steps and time limits. Some of those time limits are short.\n\n' +
            'We recommend getting advice about your situation before you take any action.',
          links: [
            { label: 'Find legal advice and information (GOV.UK)', url: 'https://www.gov.uk/find-legal-advice' },
            { label: 'Advicenow: help with going to court', url: 'https://www.advicenow.org.uk/' },
          ],
        },
        {
          id: 'out_scotland',
          type: 'outcome',
          title: 'Scotland has a different process',
          body:
            'Scottish courts do not use the small claims process described in this guide.\n\n' +
            'In Scotland, claims of £5,000 or less are usually made through a process called simple procedure, which is run by the sheriff courts.\n\n' +
            'The official guidance below explains how it works and how to start.',
          links: [
            { label: 'Simple procedure (Scottish Courts and Tribunals)', url: 'https://www.scotcourts.gov.uk/taking-action/simple-procedure/' },
            { label: 'Make a court claim for money in Scotland (mygov.scot)', url: 'https://www.mygov.scot/court-claim-money' },
          ],
        },
        {
          id: 'out_ni',
          type: 'outcome',
          title: 'Northern Ireland has a different process',
          body:
            'Courts in Northern Ireland do not use the small claims process described in this guide.\n\n' +
            'Northern Ireland has its own small claims process, which is generally for claims of £5,000 or less.\n\n' +
            'The official guidance below explains how it works and how to start.',
          links: [{ label: 'Small claims process (nidirect)', url: 'https://www.nidirect.gov.uk/articles/small-claims-process' }],
        },
      ],
    },
  },
];
