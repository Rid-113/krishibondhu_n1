import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, Modal } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LanguageToggle } from '../components/common';
import { styles } from '../styles';

export default function HomeScreen({ t, lang, setLang, profile, onNavigate }) {
  const [selectedModule, setSelectedModule] = useState(null);
  const findModule = (id) => t.modules.find((m) => m.id === id);
  const gridModules = t.modules.slice(1);

  // AI card opens the real scanner; news card opens the real news feed.
  const openModule = (mod) => {
    if (mod.id === 'ai') return onNavigate('crop');
    if (mod.id === 'news') return onNavigate('news');
    setSelectedModule(mod);
  };

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.homeScroll}>
        <View style={styles.homeHeader}>
          <View style={styles.heroTopRow}>
            <View style={styles.homeBrandRow}>
              <View style={styles.smallLogo}>
                <Ionicons name="leaf" size={18} color="#FFFFFF" />
              </View>
              <Text style={styles.homeBrandText}>{t.appName}</Text>
            </View>
            <LanguageToggle lang={lang} setLang={setLang} />
          </View>
          <View style={styles.greetingRow}>
            <View>
              <Text style={styles.greetingSmall}>{t.greeting}</Text>
              <Text style={styles.farmerName}>{profile?.full_name || t.farmerName}</Text>
            </View>
            <View style={styles.locationChip}>
              <Ionicons name="location-outline" size={14} color="#FEF3C7" />
              <Text style={styles.locationText}>{profile?.district || t.location}</Text>
            </View>
          </View>
        </View>

        <View style={styles.homeBody}>
          <TouchableOpacity style={styles.weatherCard} onPress={() => setSelectedModule(findModule('weather'))}>
            <View style={styles.weatherTop}>
              <View style={styles.sunBox}>
                <Ionicons name="sunny" size={24} color="#D97706" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.weatherTemp}>{t.weatherTemp}</Text>
                <Text style={styles.weatherDesc}>{t.weatherDesc}</Text>
              </View>
            </View>
            <View style={styles.weatherTipBox}>
              <Text style={styles.weatherTipText}>{t.weatherTip}</Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity style={styles.aiHeroCard} onPress={() => onNavigate('crop')}>
            <View style={styles.aiBadgeRow}>
              <View style={styles.aiBadge}>
                <Text style={styles.aiBadgeText}>{t.featuredLabel}</Text>
              </View>
              <Ionicons name="scan-outline" size={22} color="#FEF3C7" />
            </View>
            <Text style={styles.aiTitle}>{t.aiTitle}</Text>
            <Text style={styles.aiSub}>{t.aiSub}</Text>
          </TouchableOpacity>

          <Text style={styles.sectionTitle}>{t.marketTitle}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 18 }}>
            {t.market.map((item, idx) => (
              <TouchableOpacity key={idx} style={styles.marketChip} onPress={() => setSelectedModule(findModule('market'))}>
                <View>
                  <Text style={styles.marketName}>{item.name}</Text>
                  <Text style={styles.marketPrice}>{item.price}</Text>
                </View>
                <Ionicons
                  name={item.up ? 'trending-up' : 'trending-down'}
                  size={18}
                  color={item.up ? '#14532D' : '#D97706'}
                />
              </TouchableOpacity>
            ))}
          </ScrollView>

          <Text style={styles.sectionTitle}>{t.modulesTitle}</Text>
          <Text style={styles.sectionSub}>{t.modulesSub}</Text>
          <View style={styles.grid}>
            {gridModules.map((mod) => (
              <TouchableOpacity key={mod.id} style={styles.moduleCard} onPress={() => openModule(mod)}>
                <View style={[styles.moduleIconBox, { backgroundColor: mod.bg }]}>
                  <Ionicons name={mod.icon} size={22} color={mod.color} />
                </View>
                <Text style={styles.moduleTitle}>{mod.title}</Text>
                <Text style={styles.moduleSub}>{mod.sub}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </ScrollView>

      <Modal visible={!!selectedModule} transparent animationType="slide" onRequestClose={() => setSelectedModule(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            {selectedModule && (
              <>
                <View style={styles.moduleTag}>
                  <Text style={styles.moduleTagText}>{t.moduleTag}</Text>
                </View>
                <Text style={styles.modalTitle}>{selectedModule.title}</Text>
                {selectedModule.details.map((line, i) => (
                  <View key={i} style={styles.bulletRow}>
                    <Ionicons name="checkmark-circle" size={18} color="#14532D" />
                    <Text style={styles.bulletText}>{line}</Text>
                  </View>
                ))}
                <TouchableOpacity style={styles.primaryBtn} onPress={() => setSelectedModule(null)}>
                  <Text style={styles.primaryBtnText}>{t.closeBtn}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}
