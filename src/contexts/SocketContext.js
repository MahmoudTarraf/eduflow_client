import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import io from 'socket.io-client';
import { useAuth } from './AuthContext';

import { auth } from '../firebase';

const SocketContext = createContext();

export const useSocket = () => {
  const context = useContext(SocketContext);
  if (!context) {
    throw new Error('useSocket must be used within a SocketProvider');
  }
  return context;
};

export const SocketProvider = ({ children }) => {
  const { user } = useAuth();
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [messages, setMessages] = useState([]);
  const [notifications, setNotifications] = useState([]);

  useEffect(() => {
    let newSocket = null;

    const initSocket = async () => {
      if (!user) {
        if (socket) {
          socket.disconnect();
          setSocket(null);
          setConnected(false);
        }
        return;
      }

      const fbUser = auth.currentUser;
      if (!fbUser) return;
      
      const token = await fbUser.getIdToken();

      const rawSocketUrl = process.env.REACT_APP_SOCKET_URL || process.env.REACT_APP_API_URL || 'https://eduflow-server-87rv.onrender.com';
      const trimmedSocketUrl = rawSocketUrl ? String(rawSocketUrl).trim().replace(/\/+$/, '') : '';
      const normalizedSocketUrl = trimmedSocketUrl.endsWith('/api') ? trimmedSocketUrl.slice(0, -4) : trimmedSocketUrl;
      const socketUrl = normalizedSocketUrl || 'http://localhost:5000';

      newSocket = io(socketUrl, {
        auth: { token },
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionAttempts: 5,
        reconnectionDelay: 1000
      });

      newSocket.on('connect', () => {
        setConnected(true);
      });

      newSocket.on('disconnect', (reason) => {
        setConnected(false);
      });

      newSocket.on('connect_error', (error) => {
        console.error('Socket connection error:', error);
        setConnected(false);
      });

      newSocket.on('receive_message', (message) => {
        setMessages((prev) => [...prev, message]);
        setNotifications((prev) => [...prev, {
          id: Date.now(),
          type: 'message',
          message: `New message from ${message.sender?.name}`,
          data: message,
          timestamp: new Date()
        }]);
      });

      newSocket.on('message_sent', (data) => {});
      newSocket.on('message_error', (error) => {
        console.error('Message error:', error);
      });

      newSocket.on('user_typing', (data) => {});
      newSocket.on('user_stop_typing', (data) => {});

      newSocket.on('payment_verified', (data) => {
        setNotifications((prev) => [...prev, {
          id: Date.now(),
          type: 'payment',
          message: 'Your payment has been verified!',
          data,
          timestamp: new Date()
        }]);
      });

      newSocket.on('certificate_issued', (data) => {
        setNotifications((prev) => [...prev, {
          id: Date.now(),
          type: 'certificate',
          message: 'Your certificate is ready!',
          data,
          timestamp: new Date()
        }]);
      });

      setSocket(newSocket);
    };

    initSocket();

    return () => {
      if (newSocket) newSocket.disconnect();
    };
  }, [user]);

  // Helper functions
  const sendMessage = useCallback((data) => {
    if (socket && connected) {
      socket.emit('send_message', data);
    } else {
      console.error('Socket not connected');
    }
  }, [socket, connected]);

  const joinGroup = useCallback((groupId) => {
    if (socket && connected) {
      socket.emit('join_group', groupId);
    }
  }, [socket, connected]);

  const leaveGroup = useCallback((groupId) => {
    if (socket && connected) {
      socket.emit('leave_group', groupId);
    }
  }, [socket, connected]);

  const sendTyping = useCallback((data) => {
    if (socket && connected) {
      socket.emit('typing', data);
    }
  }, [socket, connected]);

  const sendStopTyping = useCallback((data) => {
    if (socket && connected) {
      socket.emit('stop_typing', data);
    }
  }, [socket, connected]);

  const clearNotifications = useCallback(() => {
    setNotifications([]);
  }, []);

  const removeNotification = useCallback((id) => {
    setNotifications((prev) => prev.filter(n => n.id !== id));
  }, []);

  const value = {
    socket,
    connected,
    messages,
    notifications,
    sendMessage,
    joinGroup,
    leaveGroup,
    sendTyping,
    sendStopTyping,
    clearNotifications,
    removeNotification
  };

  return (
    <SocketContext.Provider value={value}>
      {children}
    </SocketContext.Provider>
  );
};
