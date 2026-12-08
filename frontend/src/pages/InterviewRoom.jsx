import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useLocation, useNavigate } from 'react-router-dom';
import { Mic, Send } from 'lucide-react';
import axios from 'axios';

const API_URL = import.meta.env.VITE_API_URL;

const InterviewRoom = () => {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();

  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [isEnding, setIsEnding] = useState(false);
  const [interviewCompleted, setInterviewCompleted] = useState(false);
  const [questionCount, setQuestionCount] = useState(location.state?.questionCount || 1);
  const [maxQuestions, setMaxQuestions] = useState(location.state?.maxQuestions || null);
  const [isListening, setIsListening] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [micError, setMicError] = useState('');

  const messagesEndRef = useRef(null);
  const recognitionRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const audioContextRef = useRef(null);
  const shouldListenRef = useRef(false);
  const animationRef = useRef(null);
  const finalTranscriptRef = useRef('');
  const isEndingRef = useRef(false);
  const completionTimerRef = useRef(null);

  const stopListening = useCallback(() => {
    shouldListenRef.current = false;

    if (recognitionRef.current) {
      recognitionRef.current.onend = null;
      recognitionRef.current.onerror = null;
      try {
        recognitionRef.current.stop();
      } catch (err) {
        console.error('Failed to stop speech recognition:', err);
      }
      recognitionRef.current = null;
    }

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(track => track.stop());
      mediaStreamRef.current = null;
    }

    if (animationRef.current) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }

    if (audioContextRef.current) {
      if (audioContextRef.current.state !== 'closed') {
        audioContextRef.current.close().catch(() => {});
      }
      audioContextRef.current = null;
    }

    setIsListening(false);
    setAudioLevel(0);
  }, []);

  const speakText = useCallback((text) => {
    if (isEndingRef.current || !('speechSynthesis' in window)) return;

    window.speechSynthesis.cancel();

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.0;
    utterance.pitch = 1.0;
    window.speechSynthesis.speak(utterance);
  }, []);

  useEffect(() => {
    if (location.state?.initialMessage) {
      setMessages([{ role: 'ai', content: location.state.initialMessage }]);
      if (location.state.questionCount) setQuestionCount(location.state.questionCount);
      if (location.state.maxQuestions) setMaxQuestions(location.state.maxQuestions);
      speakText(location.state.initialMessage);
      return;
    }

    const loadInterview = async () => {
      try {
        const token = localStorage.getItem('token');
        const res = await axios.get(`${API_URL}/api/interview/${id}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const interview = res.data;
        const visibleMessages = (interview.messages || []).filter(m => m.role !== 'system');
        setMessages(visibleMessages);
        const total = interview.maxQuestions || null;
        setMaxQuestions(total);
        const answered = visibleMessages.filter(m => m.role === 'user').length;
        const current = total ? Math.min(total, answered + 1) : answered + 1;
        setQuestionCount(current);
        if (interview.status === 'completed' || (total && answered >= total)) {
          setInterviewCompleted(true);
        }
      } catch (err) {
        console.error(err);
      }
    };

    loadInterview();
  }, [id, location.state, speakText]);

  useEffect(() => {
    isEndingRef.current = isEnding;
  }, [isEnding]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const detectAudioLevel = (stream) => {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    const audioContext = new AudioCtx();
    audioContextRef.current = audioContext;
    if (audioContext.state === 'suspended') {
      audioContext.resume().catch(() => {});
    }

    const analyser = audioContext.createAnalyser();
    const source = audioContext.createMediaStreamSource(stream);
    source.connect(analyser);
    analyser.fftSize = 256;

    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    const checkVolume = () => {
      if (!shouldListenRef.current) {
        if (audioContext.state !== 'closed') {
          audioContext.close().catch(() => {});
        }
        return;
      }

      analyser.getByteFrequencyData(dataArray);
      const average = dataArray.reduce((sum, value) => sum + value, 0) / bufferLength;

      setAudioLevel(average);
      animationRef.current = requestAnimationFrame(checkVolume);
    };

    checkVolume();
  };

  const handleListen = async () => {
    if (loading || isEnding || interviewCompleted) return;

    setMicError('');

    if (isListening) {
      stopListening();
      return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setMicError('Speech recognition is not supported in this browser. Please use Chrome or Edge.');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError('Microphone access requires HTTPS or localhost.');
      return;
    }

    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      shouldListenRef.current = true;
      finalTranscriptRef.current = input.trim() ? `${input.trim()} ` : '';
      detectAudioLevel(stream);

      const recognition = new SpeechRecognition();
      recognitionRef.current = recognition;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'en-US';

      recognition.onstart = () => setIsListening(true);

      recognition.onresult = (event) => {
        let interimTranscript = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const transcript = event.results[i][0].transcript;

          if (event.results[i].isFinal) {
            finalTranscriptRef.current += `${transcript} `;
          } else {
            interimTranscript += transcript;
          }
        }

        setInput(finalTranscriptRef.current + interimTranscript);
      };

      recognition.onerror = (event) => {
        console.error('Speech error:', event.error);

        if (event.error === 'no-speech' || (event.error === 'aborted' && !shouldListenRef.current)) {
          return;
        }

        const errorMessages = {
          'not-allowed': 'Microphone permission was denied. Allow mic access in your browser settings.',
          'service-not-allowed': 'Speech recognition service was blocked by the browser.',
          'audio-capture': 'No working microphone was detected.',
          network: 'Speech recognition requires an active internet connection in Chrome/Edge.'
        };

        setMicError(errorMessages[event.error] || `Microphone error: ${event.error}`);
        stopListening();
      };

      recognition.onend = () => {
        if (!shouldListenRef.current || isEndingRef.current) return;

        try {
          recognitionRef.current?.start();
        } catch (err) {
          console.error('Auto-restart failed', err);
          setMicError('Microphone stopped unexpectedly. Click the mic button to resume.');
          stopListening();
        }
      };

      recognition.start();
    } catch (error) {
      console.error(error);
      stopListening();
      if (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError') {
        setMicError('Microphone permission denied. Please allow microphone access and try again.');
      } else if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
        setMicError('No microphone device found. Connect a mic and try again.');
      } else {
        setMicError('Unable to access microphone.');
      }
    }
  };

  const finalizeInterview = useCallback(async ({ speakThanks = false } = {}) => {
    if (isEndingRef.current) return;

    if (completionTimerRef.current) {
      clearTimeout(completionTimerRef.current);
      completionTimerRef.current = null;
    }

    setIsEnding(true);
    isEndingRef.current = true;
    stopListening();

    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      if (speakThanks) {
        const thanksUtterance = new SpeechSynthesisUtterance(
          'Thank you for taking this interview. Generating your feedback report now.'
        );
        thanksUtterance.rate = 1.0;
        thanksUtterance.pitch = 1.0;
        window.speechSynthesis.speak(thanksUtterance);
      }
    }

    setLoading(true);

    try {
      const token = localStorage.getItem('token');
      await axios.post(
        `${API_URL}/api/interview/${id}/end`,
        {},
        { headers: { Authorization: `Bearer ${token}` } }
      );

      navigate(`/feedback/${id}`);
    } catch (err) {
      console.error(err);
      setIsEnding(false);
      isEndingRef.current = false;
      alert('Failed to end interview');
    } finally {
      setLoading(false);
    }
  }, [id, navigate, stopListening]);

  const sendMessage = async (e) => {
    e.preventDefault();

    if (!input.trim() || loading || isEnding || interviewCompleted) return;

    stopListening();
    setMicError('');
    const userMessage = input.trim();
    setInput('');
    finalTranscriptRef.current = '';

    setMessages(prev => [...prev, { role: 'user', content: userMessage }]);
    setLoading(true);

    try {
      const token = localStorage.getItem('token');
      const res = await axios.post(
        `${API_URL}/api/interview/${id}/reply`,
        { content: userMessage },
        { headers: { Authorization: `Bearer ${token}` } }
      );

      const { message: aiReply, completed, questionCount: nextCount, maxQuestions: totalQuestions } = res.data;
      if (nextCount) setQuestionCount(nextCount);
      if (totalQuestions) setMaxQuestions(totalQuestions);

      setMessages(prev => [...prev, { role: 'ai', content: aiReply }]);
      speakText(aiReply);

      if (completed) {
        setInterviewCompleted(true);
        stopListening();
        completionTimerRef.current = setTimeout(() => {
          finalizeInterview({ speakThanks: false });
        }, 3500);
      }
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.message || 'Failed to send message');
    } finally {
      setLoading(false);
    }
  };

  const endInterview = async () => {
    if (loading || isEnding) return;

    if (!interviewCompleted && !window.confirm('End interview and generate feedback?')) return;

    if (!interviewCompleted) {
      setMessages(prev => [
        ...prev,
        {
          role: 'ai',
          content: 'Thank you for taking this interview today! Preparing your feedback report now...'
        }
      ]);
    }

    await finalizeInterview({ speakThanks: !interviewCompleted });
  };

  useEffect(() => {
    return () => {
      if (completionTimerRef.current) {
        clearTimeout(completionTimerRef.current);
      }
      stopListening();

      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [stopListening]);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100vh',
        maxWidth: '800px',
        margin: '0 auto',
        padding: '2rem 1rem'
      }}
    >
      <header
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '1rem'
        }}
      >
        <div>
          <h2 className="gradient-text">Live Interview Room</h2>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginTop: '0.25rem' }}>
            Question {questionCount}{maxQuestions ? ` of ${maxQuestions}` : ''}
          </div>
        </div>

        <button
          className="btn btn-secondary"
          onClick={endInterview}
          disabled={loading || isEnding}
        >
          {isEnding ? 'Ending...' : interviewCompleted ? 'View Feedback' : 'End Interview'}
        </button>
      </header>

      <div
        className="glass-panel"
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '2rem'
        }}
      >
        {messages.map((m, i) => (
          <div key={i} style={{ marginBottom: '1rem' }}>
            <strong>{m.role === 'user' ? 'You' : 'Interviewer'}</strong>
            <div>{m.content}</div>
          </div>
        ))}

        <div ref={messagesEndRef} />
      </div>

      {interviewCompleted && (
        <div
          className="glass-panel"
          style={{
            marginTop: '1rem',
            padding: '0.85rem 1.25rem',
            textAlign: 'center',
            color: 'var(--success)'
          }}
        >
          Thank you for completing the interview! Preparing your feedback report...
        </div>
      )}

      {micError && (
        <div
          style={{
            marginTop: '0.75rem',
            color: 'var(--danger)',
            fontSize: '0.9rem',
            textAlign: 'center'
          }}
        >
          {micError}
        </div>
      )}

      <form
        onSubmit={sendMessage}
        style={{
          display: 'flex',
          gap: '1rem',
          marginTop: '1rem'
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center'
          }}
        >
          <button
            type="button"
            onClick={handleListen}
            disabled={loading || isEnding || interviewCompleted}
            className={`btn ${isListening ? '' : 'btn-secondary'}`}
            title={isListening ? 'Stop microphone' : 'Start microphone'}
            style={{
              borderRadius: '50%',
              width: '48px',
              height: '48px',
              background: isListening ? 'var(--danger)' : ''
            }}
          >
            <Mic size={20} />
          </button>

          {isListening && (
            <div
              style={{
                width: '50px',
                height: '5px',
                background: 'gray',
                marginTop: '6px'
              }}
            >
              <div
                style={{
                  width: `${Math.min(audioLevel * 2, 100)}%`,
                  height: '100%',
                  background: 'lime'
                }}
              />
            </div>
          )}
        </div>

        <input
          className="input-field"
          style={{ flex: 1 }}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={interviewCompleted ? 'Interview complete. Generating report...' : 'Speak or type...'}
          disabled={loading || isEnding || interviewCompleted}
        />

        <button
          type="submit"
          className="btn"
          disabled={loading || isEnding || interviewCompleted || !input.trim()}
        >
          <Send size={20} />
        </button>
      </form>
    </div>
  );
};

export default InterviewRoom;
