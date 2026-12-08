import React from 'react';
import { View, Text, TextInput, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { styles, ui } from '../styles';

export function LanguageToggle({ lang, setLang }) {
  return (
    <View style={styles.langPill}>
      {[['en', 'EN'], ['bn', 'বাংলা']].map(([code, label]) => (
        <TouchableOpacity
          key={code}
          style={[styles.langBtn, lang === code && styles.langBtnActive]}
          onPress={() => setLang(code)}
        >
          <Text style={[styles.langText, lang === code && styles.langTextActive]}>{label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

export function Field({ label, icon, error, right, ...inputProps }) {
  return (
    <>
      <Text style={styles.inputLabel}>{label}</Text>
      <View style={styles.inputBox}>
        <Ionicons name={icon} size={18} color="#14532D" />
        <TextInput style={styles.textInput} placeholderTextColor="#7A8C7D" {...inputProps} />
        {right}
      </View>
      {!!error && <Text style={styles.errorText}>{error}</Text>}
    </>
  );
}

export function ScreenHeader({ title, sub, right }) {
  return (
    <View style={ui.header}>
      <View style={styles.heroTopRow}>
        <Text style={ui.headerTitle}>{title}</Text>
        {right}
      </View>
      {!!sub && <Text style={ui.headerSub}>{sub}</Text>}
    </View>
  );
}
