import React, { useState, useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { Audio } from 'expo-av';
import { Ionicons } from '@expo/vector-icons';
export const AudioRecorder = ({ onAudioRecorded, initialUri = null, }) => {
    const [recording, setRecording] = useState(null);
    const [isRecording, setIsRecording] = useState(false);
    const [recordingDuration, setRecordingDuration] = useState(0);
    const [soundUri, setSoundUri] = useState(initialUri);
    const [sound, setSound] = useState(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [playbackPosition, setPlaybackPosition] = useState(0);
    const [playbackDuration, setPlaybackDuration] = useState(0);
    const durationTimerRef = useRef(null);
    useEffect(() => {
        return () => {
            if (sound) {
                sound.unloadAsync();
            }
            if (recording) {
                recording.stopAndUnloadAsync().catch(() => { });
            }
            if (durationTimerRef.current) {
                clearInterval(durationTimerRef.current);
            }
        };
    }, [sound, recording]);
    async function startRecording() {
        try {
            const permission = await Audio.requestPermissionsAsync();
            if (permission.status !== 'granted') {
                Alert.alert('Permission Required', 'Please grant microphone permission to record voice notes describing your computer issue.');
                return;
            }
            await Audio.setAudioModeAsync({
                allowsRecordingIOS: true,
                playsInSilentModeIOS: true,
            });
            const newRecording = new Audio.Recording();
            await newRecording.prepareToRecordAsync(Audio.RecordingOptionsPresets.HIGH_QUALITY);
            await newRecording.startAsync();
            setRecording(newRecording);
            setIsRecording(true);
            setRecordingDuration(0);
            durationTimerRef.current = setInterval(() => {
                setRecordingDuration((prev) => prev + 1);
            }, 1000);
        }
        catch (err) {
            console.error('Failed to start recording', err);
            Alert.alert('Recording Error', 'Unable to start recording. Please try again.');
        }
    }
    async function stopRecording() {
        if (!recording)
            return;
        if (durationTimerRef.current) {
            clearInterval(durationTimerRef.current);
            durationTimerRef.current = null;
        }
        try {
            setIsRecording(false);
            await recording.stopAndUnloadAsync();
            const uri = recording.getURI();
            setRecording(null);
            if (uri) {
                setSoundUri(uri);
                onAudioRecorded(uri);
                // Load sound to get duration
                const { sound: newSound, status } = await Audio.Sound.createAsync({ uri }, { shouldPlay: false });
                setSound(newSound);
                if (status.isLoaded && status.durationMillis) {
                    setPlaybackDuration(status.durationMillis / 1000);
                }
            }
        }
        catch (err) {
            console.error('Failed to stop recording', err);
        }
    }
    async function togglePlayback() {
        try {
            if (!sound && soundUri) {
                const { sound: newSound } = await Audio.Sound.createAsync({ uri: soundUri }, { shouldPlay: true }, (status) => {
                    if (status.isLoaded) {
                        setPlaybackPosition((status.positionMillis || 0) / 1000);
                        if (status.durationMillis) {
                            setPlaybackDuration(status.durationMillis / 1000);
                        }
                        if (status.didJustFinish) {
                            setIsPlaying(false);
                            setPlaybackPosition(0);
                        }
                    }
                });
                setSound(newSound);
                setIsPlaying(true);
                return;
            }
            if (sound) {
                if (isPlaying) {
                    await sound.pauseAsync();
                    setIsPlaying(false);
                }
                else {
                    await sound.playAsync();
                    setIsPlaying(true);
                }
            }
        }
        catch (err) {
            console.error('Playback error', err);
        }
    }
    async function deleteRecording() {
        if (sound) {
            await sound.unloadAsync();
            setSound(null);
        }
        setSoundUri(null);
        setIsPlaying(false);
        setPlaybackPosition(0);
        setPlaybackDuration(0);
        setRecordingDuration(0);
        onAudioRecorded(null);
    }
    function formatTime(seconds) {
        const mins = Math.floor(seconds / 60);
        const secs = Math.floor(seconds % 60);
        return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
    }
    return (<View style={styles.container}>
      {/* 1. Recorded Audio State */}
      {soundUri && !isRecording ? (<View style={styles.playbackBox}>
          <TouchableOpacity style={[styles.playBtn, isPlaying ? styles.playBtnActive : null]} onPress={togglePlayback}>
            <Ionicons name={isPlaying ? 'pause' : 'play'} size={24} color="#ffffff"/>
          </TouchableOpacity>

          <View style={styles.playbackInfo}>
            <Text style={styles.playbackTitle}>Voice Note Recorded</Text>
            <Text style={styles.playbackDuration}>
              {isPlaying
                ? `${formatTime(playbackPosition)} / ${formatTime(playbackDuration)}`
                : `${formatTime(playbackDuration || recordingDuration)} duration`}
            </Text>
          </View>

          <TouchableOpacity style={styles.deleteBtn} onPress={deleteRecording} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
            <Ionicons name="trash-outline" size={22} color="#ef4444"/>
          </TouchableOpacity>
        </View>) : isRecording ? (
        /* 2. Active Recording State */
        <View style={styles.recordingBox}>
          <View style={styles.pulseDot}/>
          <Text style={styles.recordingTimer}>
            Recording... {formatTime(recordingDuration)}
          </Text>
          <TouchableOpacity style={styles.stopBtn} onPress={stopRecording}>
            <Ionicons name="stop" size={20} color="#ffffff"/>
            <Text style={styles.stopBtnText}>Stop & Save</Text>
          </TouchableOpacity>
        </View>) : (
        /* 3. Idle Start Recording State */
        <TouchableOpacity style={styles.startRecordBtn} onPress={startRecording} activeOpacity={0.8}>
          <View style={styles.micCircle}>
            <Ionicons name="mic" size={22} color="#2563eb"/>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.startRecordTitle}>Record Voice Note</Text>
            <Text style={styles.startRecordSubtitle}>
              Tap to speak & describe the computer problem
            </Text>
          </View>
        </TouchableOpacity>)}
    </View>);
};
const styles = StyleSheet.create({
    container: {
        marginVertical: 6,
    },
    startRecordBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#eff6ff',
        borderWidth: 1.5,
        borderColor: '#bfdbfe',
        borderStyle: 'dashed',
        borderRadius: 12,
        padding: 12,
    },
    micCircle: {
        width: 42,
        height: 42,
        borderRadius: 21,
        backgroundColor: '#dbeafe',
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 12,
    },
    startRecordTitle: {
        fontSize: 14,
        fontWeight: '700',
        color: '#1e40af',
    },
    startRecordSubtitle: {
        fontSize: 12,
        color: '#64748b',
        marginTop: 2,
    },
    recordingBox: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#fef2f2',
        borderWidth: 1.5,
        borderColor: '#fca5a5',
        borderRadius: 12,
        padding: 12,
    },
    pulseDot: {
        width: 12,
        height: 12,
        borderRadius: 6,
        backgroundColor: '#ef4444',
        marginRight: 10,
    },
    recordingTimer: {
        flex: 1,
        fontSize: 14,
        fontWeight: '700',
        color: '#b91c1c',
    },
    stopBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#ef4444',
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: 8,
    },
    stopBtnText: {
        color: '#ffffff',
        fontSize: 13,
        fontWeight: '700',
        marginLeft: 4,
    },
    playbackBox: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#f8fafc',
        borderWidth: 1,
        borderColor: '#cbd5e1',
        borderRadius: 12,
        padding: 10,
    },
    playBtn: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: '#2563eb',
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 10,
    },
    playBtnActive: {
        backgroundColor: '#16a34a',
    },
    playbackInfo: {
        flex: 1,
    },
    playbackTitle: {
        fontSize: 13,
        fontWeight: '700',
        color: '#1e293b',
    },
    playbackDuration: {
        fontSize: 12,
        color: '#64748b',
        marginTop: 2,
    },
    deleteBtn: {
        padding: 8,
    },
});
