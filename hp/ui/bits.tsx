import { Linking, Pressable, StyleSheet, Text, View } from 'react-native'
import { C, R } from '../state/theme.ts'

/** The well with raised chips (web: Segmented). */
export function Segmented<T extends string>({ value, options, onChange, disabled }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <View style={st.well}>
      {options.map((o) => {
        const on = o.value === value
        return (
          <Pressable key={o.value} disabled={disabled} onPress={() => !on && onChange(o.value)} style={[st.opt, on && st.optOn]}>
            <Text style={[st.optText, on && st.optTextOn]}>{o.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

/** CoinGecko's attribution, wherever its data shows (their attribution guide); opens coingecko.com. */
export function Attribution() {
  return (
    <Pressable onPress={() => void Linking.openURL('https://www.coingecko.com/en/api')} style={st.attr} hitSlop={8}>
      <Text style={st.attrText}>
        Data by <Text style={st.attrLink}>CoinGecko API</Text>
      </Text>
    </Pressable>
  )
}

const st = StyleSheet.create({
  well: { flexDirection: 'row', backgroundColor: C.well, borderRadius: R.sm + 4, padding: 4, marginHorizontal: 12, marginVertical: 12, borderWidth: 1, borderColor: C.ring },
  opt: { flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: R.sm },
  optOn: { backgroundColor: C.chipOn },
  optText: { color: C.muted, fontSize: 14, fontWeight: '500' },
  optTextOn: { color: C.ink },
  attr: { alignSelf: 'center', paddingVertical: 16 },
  attrText: { color: C.muted, fontSize: 12 },
  attrLink: { color: C.ink2, textDecorationLine: 'underline' },
})
