import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { Compass, Mic, MicOff, RotateCcw, Telescope, Volume2, VolumeX } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/AppNav";
import { LocationPicker } from "@/components/LocationPicker";
import { COMPASS_MESSAGES, useDeviceCompass } from "@/hooks/useDeviceCompass";
import { formatTime } from "@/lib/astro";
import { useSky } from "@/lib/sky-store";
import { Button } from "@/components/ui/button";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import {
  PromptInput,
  PromptInputTextarea,
  PromptInputFooter,
  PromptInputSubmit,
} from "@/components/ai-elements/prompt-input";
import { Shimmer } from "@/components/ai-elements/shimmer";

export const Route = createFileRoute("/assistant")({
  head: () => ({
    meta: [
      { title: "Vega — assistant d'observation astronomique" },
      {
        name: "description",
        content:
          "Posez vos questions à la voix ou au clavier : Vega sait où pointe votre téléphone et vous oriente vers les planètes, galaxies et nébuleuses visibles maintenant.",
      },
      { property: "og:title", content: "Vega — assistant d'observation astronomique" },
      {
        property: "og:description",
        content:
          "Un guide d'astronomie conversationnel qui connaît votre position, l'heure et la direction de votre téléphone.",
      },
    ],
  }),
  component: AssistantPage,
});

const SUGGESTIONS = [
  "Que puis-je observer aux jumelles ce soir ?",
  "Où se trouve Saturne par rapport à moi ?",
  "Qu'est-ce que je vise là, maintenant ?",
  "Quels événements astronomiques arrivent bientôt ?",
];

interface SpeechRecognitionEventLike {
  results: {
    length: number;
    [index: number]: {
      [index: number]: { transcript: string };
    };
  };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

interface SpeechRecognitionWindow extends Window {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

/** Le serveur répond par une phrase en français ; une coupure réseau, par un message technique. */
const errorMessage = ({ message }: Error) =>
  /failed to fetch|network|load failed/i.test(message)
    ? "Connexion interrompue. Vérifiez votre réseau."
    : message || "Une erreur est survenue.";

const MAX_QUESTION_LENGTH = 2000;

/** Retire la mise en forme Markdown, que la synthèse vocale lirait à voix haute. */
const spokenText = (markdown: string) =>
  markdown.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*_`#>|]+|-{2,}/g, " ");

/** Vega répond par du texte : une image distante pourrait transmettre l'échange à un tiers. */
const TEXT_ONLY = { img: () => null };

function AssistantPage() {
  const { location, date } = useSky();
  const compass = useDeviceCompass();
  const [listening, setListening] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [input, setInput] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const spokenRef = useRef<string | null>(null);
  const heading = compass.direction?.azimuth ?? null;

  const ctxRef = useRef({ location, date, direction: compass.direction });
  ctxRef.current = { location, date, direction: compass.direction };

  const { messages, sendMessage, regenerate, stop, status, error } = useChat({
    transport: new DefaultChatTransport({
      api: "/api/chat",
      prepareSendMessagesRequest: ({ messages: history }) => {
        const { location: place, date: when, direction } = ctxRef.current;
        return {
          body: {
            messages: history.map(({ role, parts }) => ({
              role,
              parts: parts.filter((part) => part.type === "text"),
            })),
            context: {
              latitude: place.latitude,
              longitude: place.longitude,
              locationName: place.name,
              dateISO: when.toISOString(),
              timeZone: place.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
              heading: direction?.azimuth ?? null,
              pitch: direction?.altitude ?? null,
            },
          },
        };
      },
    }),
  });

  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    // Sur écran tactile, le focus ouvrirait le clavier par-dessus la réponse.
    if (!busy && window.matchMedia("(pointer: fine)").matches) textareaRef.current?.focus();
  }, [busy]);

  useEffect(() => {
    const message = COMPASS_MESSAGES[compass.status];
    if (message) toast.error(message);
  }, [compass.status]);

  // En quittant la page, ni le micro ni la voix ne restent actifs.
  useEffect(
    () => () => {
      recognitionRef.current?.stop();
      window.speechSynthesis?.cancel();
    },
    [],
  );

  // Dictée vocale
  const toggleMic = useCallback(() => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const speechWindow = window as SpeechRecognitionWindow;
    const SR = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!SR) {
      toast.error("La dictée vocale n'est pas supportée par ce navigateur");
      return;
    }
    const rec = new SR();
    rec.lang = "fr-FR";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (ev) => {
      let text = "";
      for (let i = 0; i < ev.results.length; i++) {
        const transcript = ev.results[i]?.[0]?.transcript;
        if (transcript) text += transcript;
      }
      setInput(text.slice(0, MAX_QUESTION_LENGTH));
    };
    rec.onerror = () => {
      setListening(false);
      toast.error("Micro inaccessible");
    };
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    rec.start();
    setListening(true);
  }, [listening]);

  // Synthèse vocale des réponses
  useEffect(() => {
    if (!speak || busy || !window.speechSynthesis) return;
    const last = messages[messages.length - 1];
    if (!last || last.role !== "assistant") return;
    const text = last.parts
      .map((p) => (p.type === "text" ? p.text : ""))
      .join(" ")
      .trim();
    if (!text || spokenRef.current === last.id) return;
    spokenRef.current = last.id;
    const u = new SpeechSynthesisUtterance(spokenText(text));
    u.lang = "fr-FR";
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }, [messages, speak, busy]);

  const submit = (text: string) => {
    const value = text.trim();
    if (!value || busy) return;
    setInput("");
    void sendMessage({ text: value });
  };

  return (
    <main className="flex min-h-[100dvh] flex-col bg-background">
      <PageHeader
        title="Vega, votre guide d'observation"
        subtitle="Parlez-lui ou écrivez : il connaît votre position, l'heure et la direction de votre téléphone."
      />

      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pb-6">
        <div className="flex flex-wrap items-center gap-2 py-3">
          <LocationPicker className="border border-input" />
          <time
            dateTime={date.toISOString()}
            className="px-1 font-mono text-xs text-muted-foreground"
            suppressHydrationWarning
          >
            {formatTime(date, location.timeZone)}
          </time>
          <Button
            size="sm"
            variant={compass.listening ? "default" : "outline"}
            aria-pressed={compass.listening}
            onClick={compass.listening ? compass.stop : () => void compass.start()}
          >
            <Compass aria-hidden="true" />
            {!compass.listening
              ? "Activer la boussole"
              : heading === null
                ? "Boussole…"
                : `Boussole : ${Math.round(heading) % 360}°`}
          </Button>
          <Button
            size="sm"
            variant={speak ? "default" : "outline"}
            aria-pressed={speak}
            onClick={() => {
              setSpeak((v) => !v);
              if (speak) window.speechSynthesis?.cancel();
            }}
          >
            {speak ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
            Lecture vocale
          </Button>
        </div>

        <Conversation className="min-h-[45vh] flex-1 rounded-xl border border-border/60 bg-card/30">
          <ConversationContent>
            {!messages.length && (
              <div className="flex flex-col items-center gap-4 py-12 text-center">
                <div className="rounded-full bg-primary/10 p-4">
                  <Telescope className="size-7 text-primary" />
                </div>
                <div>
                  <p className="font-medium">Bonsoir, je suis Vega.</p>
                  <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                    Demandez-moi où pointer votre instrument, ce qui est visible maintenant, ou ce
                    que vous êtes en train de viser.
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {SUGGESTIONS.map((s) => (
                    <Button key={s} size="sm" variant="outline" onClick={() => submit(s)}>
                      {s}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <Message key={m.id} from={m.role}>
                <MessageContent>
                  {m.parts.map((part, i) =>
                    part.type === "text" ? (
                      <MessageResponse key={i} components={TEXT_ONLY}>
                        {part.text}
                      </MessageResponse>
                    ) : null,
                  )}
                </MessageContent>
              </Message>
            ))}

            {status === "submitted" && (
              <Shimmer className="px-2 text-sm">Vega consulte le ciel…</Shimmer>
            )}
            {error && (
              <div role="alert" className="flex flex-wrap items-center gap-3 px-2 text-sm">
                <p className="text-destructive">{errorMessage(error)}</p>
                <Button size="sm" variant="outline" onClick={() => void regenerate()}>
                  <RotateCcw aria-hidden="true" /> Réessayer
                </Button>
              </div>
            )}
          </ConversationContent>
          <ConversationScrollButton />
        </Conversation>

        <PromptInput
          className="mt-3"
          onSubmit={(_, e) => {
            e.preventDefault();
            submit(input);
          }}
        >
          <PromptInputTextarea
            ref={textareaRef}
            value={input}
            maxLength={MAX_QUESTION_LENGTH}
            aria-label="Votre question"
            onChange={(e) => setInput(e.target.value)}
            placeholder={listening ? "Je vous écoute…" : "Posez votre question sur le ciel…"}
          />
          <PromptInputFooter className="justify-end gap-2">
            <Button
              type="button"
              size="icon-sm"
              variant={listening ? "default" : "ghost"}
              onClick={toggleMic}
              aria-label={listening ? "Arrêter la dictée" : "Dicter la question"}
              aria-pressed={listening}
            >
              {listening ? <MicOff className="size-4" /> : <Mic className="size-4" />}
            </Button>
            <PromptInputSubmit
              status={status === "error" ? "ready" : status}
              onStop={() => void stop()}
              aria-label={busy ? "Arrêter la réponse" : "Envoyer"}
              disabled={!busy && !input.trim()}
            />
          </PromptInputFooter>
        </PromptInput>
      </div>
    </main>
  );
}
