"use client";

import { useState, useEffect, useRef } from 'react';
import { MessageCircle, SquarePen, X } from 'lucide-react';
import {
  ChatComposer,
  ChatLayout,
  ChatMessage as ChatMessageRow,
  ChatMessageBubble,
  ChatMessageList,
} from '@astryxdesign/core/Chat';
import { Markdown } from '@astryxdesign/core/Markdown';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { HStack } from '@astryxdesign/core/HStack';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { db, auth } from '../../firebase';
import { getIdToken } from 'firebase/auth';
import { collection, query, orderBy, limit, addDoc, serverTimestamp, getDocs, writeBatch } from 'firebase/firestore';
import { track } from '../../lib/analytics';
import type { AuthUser } from '../../types';

/** One turn of the conversation, as shown and as saved in `users/{uid}/chatHistory`. */
interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** What the askAssistant function answers with. */
type AssistantReply =
  | { ok: true; response: ChatMessage; error?: string }
  | { ok?: false; error?: string };

interface ChatAssistantProps {
  user: AuthUser | null;
  firstName?: string;
}

const ASSISTANT_URL = 'https://us-central1-greenhouse-jobs-scrapper.cloudfunctions.net/askAssistant';
const HISTORY_LOAD = 60;   // most recent saved messages shown when the chat opens
const HISTORY_SEND = 30;   // recent messages the assistant sees for context

const SUGGESTIONS = [
  "What came in today that fits me?",
  "Latest jobs in California in the past 24 hours",
  "Remote roles posted this week",
  "Which companies posted the most today?",
];

const greetingFor = (name: string): string =>
  `Hi${name ? ` ${name}` : ''}! I'm JobWatch AI. Ask me about new jobs by place, time or company, your best matches, or anything about your search.`;

export default function ChatAssistant({ user, firstName = '' }: ChatAssistantProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([{ role: 'assistant', content: greetingFor(firstName) }]);
  const [loading, setLoading] = useState(false);
  const [hasHistory, setHasHistory] = useState(false);
  const panelRef = useRef<HTMLElement>(null);

  // Load the most recent saved turns (newest first, then put back in order).
  useEffect(() => {
    const uid = user?.uid;
    if (!uid) return;

    async function loadHistory(uid: string) {
      try {
        const q = query(
          collection(db, "users", uid, "chatHistory"),
          orderBy("timestamp", "desc"),
          limit(HISTORY_LOAD)
        );
        const snapshot = await getDocs(q);
        const history = snapshot.docs
          .map(doc => ({ role: doc.data().role as unknown, content: doc.data().content as unknown }))
          .filter((m): m is ChatMessage => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
          .reverse();
        if (history.length > 0) {
          setMessages(history);
          setHasHistory(true);
        }
      } catch (error) {
        console.error("Error loading chat history:", error);
      }
    }

    loadHistory(uid);
  }, [user?.uid]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the greeting follows the name, which arrives after the first render
    if (!hasHistory) setMessages([{ role: 'assistant', content: greetingFor(firstName) }]);
  }, [firstName, hasHistory]);

  // Put the cursor in the composer when the panel opens. ChatLayout keeps the
  // newest message in view on its own.
  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(() => {
      panelRef.current?.querySelector<HTMLElement>('[contenteditable="true"], textarea, input')?.focus();
    }, 100);
    return () => clearTimeout(t);
  }, [isOpen]);

  const saveMessage = async (role: ChatMessage['role'], content: string) => {
    if (!user?.uid) return;
    try {
      await addDoc(collection(db, "users", user.uid, "chatHistory"), {
        role,
        content,
        timestamp: serverTimestamp()
      });
    } catch (error) {
      console.error("Error saving message:", error);
    }
  };

  const startNewChat = async () => {
    if (loading) return;
    setMessages([{ role: 'assistant', content: greetingFor(firstName) }]);
    setHasHistory(false);
    track('assistant_chat_cleared');
    if (!user?.uid) return;
    try {
      const snapshot = await getDocs(query(collection(db, "users", user.uid, "chatHistory"), limit(500)));
      const batch = writeBatch(db);
      snapshot.docs.forEach(d => batch.delete(d.ref));
      await batch.commit();
    } catch (error) {
      console.error("Error clearing chat history:", error);
    }
  };

  const handleSend = async (text: string) => {
    const userContent = text.trim();
    if (!userContent || loading) return;

    const userMessage: ChatMessage = { role: 'user', content: userContent };
    const newMessages = [...messages, userMessage];
    
    setMessages(newMessages);
    setHasHistory(true);
    setLoading(true);

    // Save user message to Firestore
    saveMessage('user', userContent);

    const startedAt = Date.now();
    track('assistant_message_sent', { message_count: newMessages.length, char_count: userContent.length });

    try {
      // Signed out here means getIdToken throws, which the catch below reports.
      const idToken = await getIdToken(auth.currentUser as AuthUser);
      const response = await fetch(ASSISTANT_URL, {
        method: 'POST',
        headers: {
          "X-Session-Token": localStorage.getItem("jw_session_token") || "",
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`,
        },
        // The greeting is local UI, not part of the conversation.
        body: JSON.stringify({ messages: newMessages.filter(m => m.role === 'user' || m.role === 'assistant').slice(-HISTORY_SEND) }),
      });

      const data: AssistantReply = await response.json().catch(() => ({}));
      if (response.ok && data.ok) {
        const assistantMsg = data.response;
        setMessages([...newMessages, assistantMsg]);
        // Save assistant response to Firestore
        saveMessage('assistant', assistantMsg.content);
        track('assistant_message_received', { duration_ms: Date.now() - startedAt });
      } else {
        const errorMsg: ChatMessage = { role: 'assistant', content: `Error: ${data.error || 'Something went wrong.'}` };
        setMessages([...newMessages, errorMsg]);
        track('assistant_message_failed', { reason: data?.error?.slice(0, 80) || 'unknown' });
      }
    } catch (error) {
      const errorMsg: ChatMessage = { role: 'assistant', content: 'Sorry, I failed to connect to the assistant.' };
      setMessages([...newMessages, errorMsg]);
      track('assistant_message_failed', { reason: (error as { message?: string } | null)?.message?.slice(0, 80) || 'network' });
    } finally {
      setLoading(false);
    }
  };

  const showSuggestions = !loading && !hasHistory && messages.length === 1;

  return (
    <VStack gap={4} hAlign="end" className="fixed bottom-6 right-6 z-50">
      {isOpen && (
        <Card
          padding={0}
          elevation="high"
          width="min(24rem, calc(100vw - 3rem))"
          height="min(37.5rem, calc(100dvh - 8rem))"
        >
          <VStack ref={panelRef} height="100%">
            <HStack gap={2} align="center" justify="between" paddingInline={4} paddingBlock={2} className="border-b border-border">
              <Text weight="semibold">JobWatch AI</Text>
              <HStack gap={1}>
                <IconButton
                  variant="ghost"
                  size="sm"
                  label="Start a new conversation"
                  tooltip="New conversation"
                  icon={<SquarePen size={16} aria-hidden />}
                  onClick={startNewChat}
                  isDisabled={loading}
                />
                <IconButton
                  variant="ghost"
                  size="sm"
                  label="Close"
                  icon={<X size={16} aria-hidden />}
                  onClick={() => setIsOpen(false)}
                />
              </HStack>
            </HStack>

            <VStack className="min-h-0 flex-1">
              <ChatLayout
                density="compact"
                composer={
                  <ChatComposer
                    density="compact"
                    placeholder="Ask me anything"
                    onSubmit={(value) => handleSend(value)}
                  />
                }
              >
                <ChatMessageList density="compact" isStreaming={loading}>
                  {messages.map((msg, idx) => (
                    <ChatMessageRow key={idx} sender={msg.role}>
                      {msg.role === 'user' ? (
                        <ChatMessageBubble>{msg.content}</ChatMessageBubble>
                      ) : (
                        <Markdown density="compact">
                          {msg.content}
                        </Markdown>
                      )}
                    </ChatMessageRow>
                  ))}
                  {showSuggestions && (
                    <HStack gap={2} wrap="wrap">
                      {SUGGESTIONS.map((text) => (
                        <Button key={text} size="sm" label={text} onClick={() => handleSend(text)} />
                      ))}
                    </HStack>
                  )}
                  {loading && (
                    <ChatMessageRow sender="assistant">
                      <Spinner size="sm" aria-label="The assistant is replying" />
                    </ChatMessageRow>
                  )}
                </ChatMessageList>
              </ChatLayout>
            </VStack>
          </VStack>
        </Card>
      )}

      <IconButton
        variant="primary"
        size="lg"
        elevation="med"
        label={isOpen ? 'Close JobWatch AI' : 'Open JobWatch AI'}
        tooltip={isOpen ? undefined : 'Ask JobWatch AI'}
        icon={isOpen ? <X size={20} aria-hidden /> : <MessageCircle size={20} aria-hidden />}
        onClick={() => setIsOpen(!isOpen)}
      />
    </VStack>
  );
}

