import React, { useState, useEffect } from 'react';
import { View, Text, SafeAreaView, TouchableOpacity, ActivityIndicator, Alert, ScrollView } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { apiClient } from '../src/api/client';
import StatusModal from '../src/components/StatusModal';

interface Question {
  q: string;
  options: string[];
  answer: string;
}

export default function QuizScreen() {
  const { id, lang = 'english' } = useLocalSearchParams();
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, string>>({});
  const [attempts, setAttempts] = useState<Record<number, number>>({});
  const [incorrectMap, setIncorrectMap] = useState<Record<number, boolean>>({});
  const [revealedMap, setRevealedMap] = useState<Record<number, boolean>>({});
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [statusModalContent, setStatusModalContent] = useState({ title: '', message: '', type: 'success' });
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const fetchModule = async () => {
      try {
        const response = await apiClient.get(`/content/modules`);
        const module = response.data.find((m: any) => m.id === id);
        
        if (module) {
          const currentQuizQuestions = lang === 'english' ? module.quiz_questions : module[`quiz_questions_${lang}`] || module.quiz_questions;
          
          if (currentQuizQuestions && currentQuizQuestions.length > 0) {
            setQuestions(currentQuizQuestions);
          } else {
            // If no questions, auto pass for now
            Alert.alert('No Quiz', 'There are no quiz questions for this module. Marking as passed!');
            submitScore(100);
          }
        }
      } catch (err) {
        console.error('Failed to load quiz:', err);
        Alert.alert('Error', 'Could not load quiz data');
      } finally {
        setLoading(false);
      }
    };
    
    fetchModule();
  }, [id, lang]);

  const submitScore = async (score: number) => {
    setSubmitting(true);
    try {
      await apiClient.post('/content/submit-quiz', {
        module_id: id,
        score
      });
      
      setStatusModalContent({
        title: 'Congratulations! 🎉',
        message: 'You have successfully completed this module.',
        type: 'success'
      });
      setShowStatusModal(true);
    } catch (err) {
      console.error('Failed to submit score:', err);
      Alert.alert('Error', 'Failed to save your progress.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOptionSelect = (qIndex: number, option: string) => {
    if (revealedMap[qIndex]) return;
    setSelectedAnswers(prev => ({ ...prev, [qIndex]: option }));
    setIncorrectMap(prev => ({ ...prev, [qIndex]: false }));
  };

  const handleSubmitAll = () => {
    const unanswered = questions.some((_, idx) => !selectedAnswers[idx] && !revealedMap[idx]);
    if (unanswered) {
      Alert.alert('Incomplete Quiz', 'Please answer all questions before submitting.');
      return;
    }

    let hasPendingIncorrect = false;
    let justRevealed = false;
    const nextAttempts = { ...attempts };
    const nextIncorrect = { ...incorrectMap };
    const nextRevealed = { ...revealedMap };

    questions.forEach((q, idx) => {
      if (nextRevealed[idx]) return;
      if (selectedAnswers[idx] !== q.answer) {
        const count = (nextAttempts[idx] || 0) + 1;
        nextAttempts[idx] = count;
        if (count >= 2) {
          nextRevealed[idx] = true;
          nextIncorrect[idx] = false;
          justRevealed = true;
        } else {
          nextIncorrect[idx] = true;
          hasPendingIncorrect = true;
        }
      } else {
        nextIncorrect[idx] = false;
      }
    });

    setAttempts(nextAttempts);
    setIncorrectMap(nextIncorrect);
    setRevealedMap(nextRevealed);

    if (!hasPendingIncorrect && !justRevealed) {
      submitScore(100);
    } else if (hasPendingIncorrect) {
      Alert.alert('Check Your Answers', 'Some answers are incorrect. Please review the highlighted questions and try again.');
    } else if (justRevealed) {
      Alert.alert('Review Answers', 'Max attempts reached on some questions. Please review the correct answers highlighted in green, then tap Finish Module.');
    }
  };

  if (loading) {
    return (
      <SafeAreaView className="flex-1 bg-cream items-center justify-center pt-8">
        <ActivityIndicator size="large" color="#0B5B31" />
      </SafeAreaView>
    );
  }

  if (questions.length === 0) return null; // handled in useEffect

  const answeredCount = questions.filter((_, idx) => Boolean(selectedAnswers[idx]) || revealedMap[idx]).length;
  const allAnswered = answeredCount === questions.length;

  return (
    <SafeAreaView className="flex-1 bg-sand pt-8">
      {/* Header */}
      <View className="bg-white px-6 py-5 shadow-sm flex-row items-center justify-between" style={{ position: 'relative' }}>
        <TouchableOpacity onPress={() => router.back()} className="w-10 h-10 items-center justify-center bg-red-50 rounded-full">
           <Text className="text-red-500 font-bold text-lg">✕</Text>
        </TouchableOpacity>
        <Text className="text-lg font-bold text-charcoal">Module Quiz</Text>
        <View className="w-10" />
        
        {/* Decorative Brand Line - Absolute Bottom of Header */}
        <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 6, flexDirection: 'row' }}>
          <View style={{ flex: 1, backgroundColor: '#0B5B31' }} />
          <View style={{ width: 0, height: 0, borderTopWidth: 6, borderTopColor: '#0B5B31', borderRightWidth: 6, borderRightColor: 'transparent', marginLeft: -1 }} />
          <View style={{ width: 4, height: 6, backgroundColor: 'transparent' }} />
          <View style={{ width: 0, height: 0, borderBottomWidth: 6, borderBottomColor: '#D32F2F', borderLeftWidth: 6, borderLeftColor: 'transparent', marginRight: -1 }} />
          <View style={{ flex: 1, backgroundColor: '#D32F2F' }} />
        </View>
      </View>

      {/* Progress */}
      <View className="px-6 py-4">
        <Text className="text-moss font-bold mb-2">{answeredCount} of {questions.length} Answered</Text>
        <View className="h-2 bg-sage/20 rounded-full overflow-hidden">
          <View 
            className="h-full bg-[#D32F2F]" 
            style={{ width: `${(answeredCount / questions.length) * 100}%` }} 
          />
        </View>
      </View>

      {/* All Questions Scrollable */}
      <ScrollView className="flex-1" contentContainerStyle={{ paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
        {questions.map((question, qIndex) => {
          const selection = selectedAnswers[qIndex];
          const isIncorrect = !!incorrectMap[qIndex];
          const showCorrectAnswer = !!revealedMap[qIndex];
          const qAttempts = attempts[qIndex] || 0;

          return (
            <View key={qIndex} className="bg-white mx-6 p-6 rounded-3xl shadow-sm border border-gray-100 mb-5">
              <Text className="text-xs font-bold uppercase tracking-wider text-moss mb-2">
                Question {qIndex + 1} of {questions.length}
              </Text>
              <Text className="text-lg font-bold text-charcoal mb-5 leading-tight">
                {question.q}
              </Text>

              {question.options.map((option, idx) => {
                const isSelected = selection === option;
                const isActualAnswer = option === question.answer;

                let borderClass = 'border-sage/20 bg-cream';
                let textClass = 'text-slate';

                if (showCorrectAnswer) {
                  if (isActualAnswer) {
                    borderClass = 'border-moss bg-green-50 border-2';
                    textClass = 'text-moss font-bold';
                  } else if (isSelected) {
                    borderClass = 'border-red-500 bg-red-50';
                    textClass = 'text-red-600';
                  }
                } else if (isSelected) {
                  if (isIncorrect) {
                    borderClass = 'border-red-500 bg-red-50';
                    textClass = 'text-red-600 font-bold';
                  } else {
                    borderClass = 'border-moss/50 bg-blue-50';
                    textClass = 'text-moss font-bold';
                  }
                }

                return (
                  <TouchableOpacity
                    key={idx}
                    onPress={() => handleOptionSelect(qIndex, option)}
                    className={`p-4 rounded-xl mb-3 border ${borderClass}`}
                  >
                    <Text className={`font-medium ${textClass}`}>
                      {option}
                    </Text>
                  </TouchableOpacity>
                );
              })}

              {isIncorrect && (
                <View className="bg-red-50 p-3 rounded-xl mt-1 border border-red-200">
                  <Text className="text-red-600 font-bold text-center text-xs">
                    Incorrect. {2 - qAttempts} attempt(s) left.
                  </Text>
                </View>
              )}

              {showCorrectAnswer && (
                <View className="bg-green-50 p-3 rounded-xl mt-1 border border-green-200">
                  <Text className="text-green-700 font-bold text-center text-xs">
                    Max attempts reached. See correct answer above.
                  </Text>
                </View>
              )}
            </View>
          );
        })}

        {/* Footer Submit */}
        <View className="pt-2 pb-10">
          <View style={{ height: 6, flexDirection: 'row', width: '100%', marginBottom: 20 }}>
            <View style={{ flex: 1, backgroundColor: '#0B5B31' }} />
            <View style={{ width: 0, height: 0, borderTopWidth: 6, borderTopColor: '#0B5B31', borderRightWidth: 6, borderRightColor: 'transparent', marginLeft: -1 }} />
            <View style={{ width: 4, height: 6, backgroundColor: 'transparent' }} />
            <View style={{ width: 0, height: 0, borderBottomWidth: 6, borderBottomColor: '#D32F2F', borderLeftWidth: 6, borderLeftColor: 'transparent', marginRight: -1 }} />
            <View style={{ flex: 1, backgroundColor: '#D32F2F' }} />
          </View>

          <View className="px-6">
            <TouchableOpacity 
              disabled={!allAnswered || submitting}
              onPress={handleSubmitAll}
              className={`py-4 rounded-xl items-center w-full ${(!allAnswered || submitting) ? 'bg-primary-300' : 'bg-[#D32F2F]'}`}
            >
              <Text className="text-white font-bold text-lg">
                {submitting ? 'Submitting...' : Object.values(revealedMap).some(Boolean) && !Object.values(incorrectMap).some(Boolean) ? 'Finish Module' : 'Submit Quiz'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>

      <StatusModal
        visible={showStatusModal}
        title={statusModalContent.title}
        message={statusModalContent.message}
        isError={statusModalContent.type === 'error'}
        onClose={() => {
          setShowStatusModal(false);
          if (statusModalContent.type === 'success') {
            router.push({ pathname: '/library', params: { justCompleted: 'true' } });
          }
        }}
      />
    </SafeAreaView>
  );
}
