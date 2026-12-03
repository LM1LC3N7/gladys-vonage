// -----------------------------------------------------------------------------
// Texts shown to the user (status, buttons, scene errors), English and
// French. None of them ever holds the API key, the API secret, a whole phone
// number or what Vonage answered word for word (only the number of its status,
// e.g. "status 9", a fixed value of its documentation).
// -----------------------------------------------------------------------------

const two = (n) => String(n).padStart(2, '0');

/** "14:05 UTC": the module serves every country, so the status names UTC. */
export function utcTime(t) {
  const d = new Date(t);
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
}

export const T = {
  status: {
    no_key: {
      en: 'Type the Vonage API key in the configuration.',
      fr: "Saisissez la clé d'API Vonage dans la configuration.",
    },
    bad_key: {
      en: 'The API key holds characters Vonage keys never have (spaces, colon, accents): copy it again from the API Dashboard.',
      fr: "La clé d'API contient des caractères qu'une clé Vonage n'a jamais (espaces, deux-points, accents) : copiez-la à nouveau depuis l'API Dashboard.",
    },
    no_secret: {
      en: 'Type the Vonage API secret in the configuration.',
      fr: "Saisissez le secret d'API Vonage dans la configuration.",
    },
    bad_secret: {
      en: 'The API secret holds characters Vonage secrets never have (spaces, accents), or is shorter than 8: copy it again.',
      fr: "Le secret d'API contient des caractères qu'un secret Vonage n'a jamais (espaces, accents), ou fait moins de 8 caractères : copiez-le à nouveau.",
    },
    bad_sender: {
      en: 'The sender must be 1 to 11 letters, digits or spaces (at least one letter), or a number in the international format: nothing is sent until it is fixed.',
      fr: "L'émetteur doit faire 1 à 11 lettres, chiffres ou espaces (dont au moins une lettre), ou être un numéro au format international : rien n'est envoyé tant qu'il n'est pas corrigé.",
    },
    no_recipients: {
      en: 'Type the allowed numbers in the configuration: messages go only to them.',
      fr: 'Saisissez les numéros autorisés dans la configuration : les messages ne partent que vers eux.',
    },
    bad_recipients: {
      en: 'The allowed numbers do not read (international format with + or 00, 10 at most): nothing is sent until they are fixed.',
      fr: "Les numéros autorisés sont illisibles (format international avec + ou 00, 10 au plus) : rien n'est envoyé tant qu'ils ne sont pas corrigés.",
    },
    config_unread: (seconds) => ({
      en: `The configuration could not be read from Gladys: new try in ${seconds} s.`,
      fr: `La configuration n'a pas pu être lue depuis Gladys : nouvel essai dans ${seconds} s.`,
    }),
    refused: {
      en: 'Vonage refused the API key or the secret at the last send (401 or status 4): no scene uses them any more. Type other ones, or check them with "Send a test SMS".',
      fr: "Vonage a refusé la clé ou le secret d'API au dernier envoi (401 ou statut 4) : plus aucune scène ne les utilise. Saisissez-en d'autres, ou vérifiez-les avec « Envoyer un SMS de test ».",
    },
    paused: (time, why) => ({
      en: `Vonage ${why === 'rate_limited' ? 'asked to slow down (429 or status 1)' : 'is failing (5xx)'}: nothing is sent before ${time}.`,
      fr: `Vonage ${why === 'rate_limited' ? 'a demandé de ralentir (429 ou statut 1)' : 'est en panne (5xx)'} : rien n'est envoyé avant ${time}.`,
    }),
    credit: {
      en: 'Vonage answered status 9 (not enough credit) at the last send: top up your Vonage account.',
      fr: 'Vonage a répondu statut 9 (crédit insuffisant) au dernier envoi : rechargez votre compte Vonage.',
    },
    sender: {
      en: 'Vonage refused the sender at the last send (status 15): some countries (United States, Canada...) need a Vonage number as sender. Change the sender field.',
      fr: "Vonage a refusé l'émetteur au dernier envoi (statut 15) : certains pays (États-Unis, Canada...) exigent un numéro Vonage comme émetteur. Changez le champ émetteur.",
    },
    account: {
      en: 'Vonage says the account is barred or not enabled for the SMS API (status 8 or 11): check it in the Vonage dashboard.',
      fr: "Vonage dit que le compte est suspendu ou non activé pour l'API SMS (statut 8 ou 11) : vérifiez-le dans le tableau de bord Vonage.",
    },
    ready: (cap) => ({
      en: `Ready: messages leave only from a scene action or the test button, to the allowed numbers, ${cap} SMS per 24 hours at most.`,
      fr: `Prêt : un message ne part que d'une action de scène ou du bouton de test, vers les numéros autorisés, ${cap} SMS par 24 heures au plus.`,
    }),
    data_unwritable: {
      en: ' /data could not be written: until it is, 2 SMS per 24 hours at most leave.',
      fr: " /data n'a pas pu être écrit : tant qu'il ne l'est pas, 2 SMS par 24 heures au plus partent.",
    },
    data_unreadable: {
      en: ' /data is unreadable: until it is read, 2 SMS per 24 hours at most leave.',
      fr: " /data est illisible : tant qu'il n'est pas lu, 2 SMS par 24 heures au plus partent.",
    },
  },

  // Why a message did not leave, or may have left.
  reason: {
    no_key: { en: 'no API key', fr: "pas de clé d'API" },
    bad_key: { en: 'the API key does not read', fr: "la clé d'API est illisible" },
    no_secret: { en: 'no API secret', fr: "pas de secret d'API" },
    bad_secret: { en: 'the API secret does not read', fr: "le secret d'API est illisible" },
    bad_sender: { en: 'the sender does not read', fr: "l'émetteur est illisible" },
    data_pending: { en: '/data is not read yet', fr: "/data n'est pas encore lu" },
    data_unsafe: {
      en: '/data is unreadable or could not be written: 2 SMS per 24 hours at most',
      fr: "/data est illisible ou n'a pas pu être écrit : 2 SMS par 24 heures au plus",
    },
    config_unread: {
      en: 'the configuration is not read yet',
      fr: "la configuration n'est pas encore lue",
    },
    no_recipients: {
      en: 'no allowed number in the configuration',
      fr: 'aucun numéro autorisé dans la configuration',
    },
    bad_recipients: {
      en: 'the allowed numbers of the configuration do not read',
      fr: 'les numéros autorisés de la configuration sont illisibles',
    },
    bad_number: {
      en: 'a number does not read (international format with + or 00)',
      fr: 'un numéro est illisible (format international avec + ou 00)',
    },
    national: {
      en: 'a number is written without its country code (start it with + or 00)',
      fr: 'un numéro est écrit sans son indicatif de pays (commencez-le par + ou 00)',
    },
    not_listed: {
      en: 'a number is not among the allowed numbers of the configuration',
      fr: "un numéro n'est pas parmi les numéros autorisés de la configuration",
    },
    empty_text: { en: 'the text is empty', fr: 'le texte est vide' },
    queue_full: {
      en: 'too many messages waiting for their turn',
      fr: 'trop de messages attendent leur tour',
    },
    time: { en: 'no time left for the request', fr: 'plus le temps de faire la requête' },
    stopped: { en: 'the integration stopped', fr: "l'intégration s'est arrêtée" },
    paused: { en: 'Vonage asked for a pause', fr: 'Vonage a demandé une pause' },
    cap: {
      en: 'the cap of SMS per 24 hours is reached',
      fr: 'le plafond de SMS par 24 heures est atteint',
    },
    refused: {
      en: 'the API key or the secret was refused (401 or status 4)',
      fr: "la clé ou le secret d'API a été refusé (401 ou statut 4)",
    },
    credit: { en: 'credit used up (status 9)', fr: 'crédit épuisé (statut 9)' },
    invalid: {
      en: 'refused by Vonage (status 2, 3, 14, 22, 23 or 32)',
      fr: 'refusé par Vonage (statut 2, 3, 14, 22, 23 ou 32)',
    },
    recipient: {
      en: 'number refused by Vonage (status 6 or 33)',
      fr: 'numéro refusé par Vonage (statut 6 ou 33)',
    },
    barred: { en: 'number barred (status 7)', fr: 'numéro bloqué (statut 7)' },
    whitelist: {
      en: 'demo account: number not on its list of test numbers (status 29)',
      fr: 'compte de démonstration : numéro absent de sa liste de numéros de test (statut 29)',
    },
    busy: {
      en: 'too many connections on the account (status 10)',
      fr: 'trop de connexions sur le compte (statut 10)',
    },
    too_long: { en: 'message too long (status 12)', fr: 'message trop long (statut 12)' },
    sender: { en: 'sender refused (status 15)', fr: 'émetteur refusé (statut 15)' },
    account: {
      en: 'account barred or not enabled for the SMS API (status 8 or 11)',
      fr: "compte suspendu ou non activé pour l'API SMS (statut 8 ou 11)",
    },
    rate_limited: {
      en: 'Vonage asked to slow down (429 or status 1)',
      fr: 'Vonage a demandé de ralentir (429 ou statut 1)',
    },
    server: { en: 'Vonage failed (5xx)', fr: 'Vonage en panne (5xx)' },
    timeout: { en: 'Vonage did not answer in time', fr: "Vonage n'a pas répondu à temps" },
    network: { en: 'network error', fr: 'erreur réseau' },
    redirect: { en: 'unexpected redirect', fr: 'redirection inattendue' },
    http: { en: 'unexpected answer', fr: 'réponse inattendue' },
    too_large: { en: 'answer too large', fr: 'réponse trop grande' },
    unreadable: { en: 'answer that does not read', fr: 'réponse illisible' },
    unknown_status: {
      en: 'status not documented as a refusal',
      fr: 'statut non documenté comme un refus',
    },
    partial: {
      en: 'some parts of the message were taken, others not',
      fr: "certaines parties du message ont été prises, d'autres non",
    },
  },

  /** The summary of a send, for the scene log and the test button. */
  summary({ accepted, uncertain, notSent, reasons, truncated }) {
    const why = (lang) => [...reasons].map((r) => T.reason[r]?.[lang] ?? r).join(', ');
    const parts = { en: [], fr: [] };
    if (accepted) {
      parts.en.push(`${accepted} SMS accepted by Vonage`);
      parts.fr.push(`${accepted} SMS accepté(s) par Vonage`);
    }
    if (uncertain) {
      parts.en.push(
        `${uncertain} sent without confirmation (may have left: not tried again, to avoid a second paid message)`,
      );
      parts.fr.push(
        `${uncertain} envoyé(s) sans confirmation (a pu partir : pas de nouvel essai, pour éviter un second message payant)`,
      );
    }
    if (notSent) {
      parts.en.push(`${notSent} not sent`);
      parts.fr.push(`${notSent} non envoyé(s)`);
    }
    let en = parts.en.join('; ');
    let fr = parts.fr.join(' ; ');
    if (reasons.size) {
      en += ` (${why('en')})`;
      fr += ` (${why('fr')})`;
    }
    if (truncated) {
      en += '. The text was cut to the maximum number of parts per message.';
      fr += '. Le texte a été coupé au nombre maximal de parties par message.';
    }
    return { en: `${en}.`.replace('..', '.'), fr: `${fr}.`.replace('..', '.') };
  },

  check: {
    ok: (balance) => ({
      en: `Vonage accepted the API key and the secret.${balance ? ` Balance: ${balance}.` : ''}`,
      fr: `Vonage a accepté la clé et le secret d'API.${balance ? ` Solde : ${balance}.` : ''}`,
    }),
    refused: {
      en: 'The Vonage account API refused the API key or the secret (401). This alone does not block sending: the "Send a test SMS" button tells whether they can send.',
      fr: "L'API de compte Vonage a refusé la clé ou le secret d'API (401). Cela seul ne bloque pas l'envoi : le bouton « Envoyer un SMS de test » dit s'ils peuvent envoyer.",
    },
    refused_blocked: {
      en: 'The Vonage account API refused the API key or the secret (401), and Vonage had already refused them for sending: scenes still do not use them. Type other ones, or check them with "Send a test SMS".',
      fr: "L'API de compte Vonage a refusé la clé ou le secret d'API (401), et Vonage les avait déjà refusés à l'envoi : les scènes ne les utilisent toujours pas. Saisissez-en d'autres, ou vérifiez-les avec « Envoyer un SMS de test ».",
    },
  },

  testText: 'Gladys: test SMS from the Vonage integration.',
};

/** An Error for a scene log: English first, then French. */
export function sceneError(message) {
  return new Error(`${message.en} | ${message.fr}`);
}

/** A reason alone, as a two-language message. */
export function reasonMessage(code, prefix = { en: 'Nothing sent', fr: 'Rien envoyé' }) {
  const r = T.reason[code] ?? { en: code, fr: code };
  return { en: `${prefix.en}: ${r.en}.`, fr: `${prefix.fr} : ${r.fr}.` };
}
