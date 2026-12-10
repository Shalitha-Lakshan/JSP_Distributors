import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, RotateCcw } from "lucide-react-native";
import { LedgerEntry } from "../../types";
import { formatDateTimeLK, formatLKR } from "../../utils/formatters";
import { BorderRadius, Colors, Spacing, Typography } from "../../theme/colors";

interface LedgerTransactionRowProps {
  entry: LedgerEntry;
}

export const LedgerTransactionRow: React.FC<LedgerTransactionRowProps> = ({ entry }) => {
  const isChequeReturn = entry.type === "cheque_return";
  const isReturn = entry.type === "return";
  const isSale = entry.type === "sale";
  const isBouncedPayment = entry.type === "payment" && entry.chequeStatus === "returned";
  const isDebit = (entry.debit || 0) > 0;
  const isCredit = (entry.credit || 0) > 0;

  const badgeLabel = isChequeReturn
    ? "CHEQUE RETURNED"
    : isSale
    ? "INVOICE / DEBIT"
    : isReturn
    ? "MARKET RETURN"
    : isBouncedPayment
    ? "PAYMENT (BOUNCED)"
    : "PAYMENT / CREDIT";

  return (
    <View style={[styles.container, isChequeReturn && styles.chequeReturnContainer]}>
      <View style={styles.leftColumn}>
        <View
          style={[
            styles.iconWrapper,
            isChequeReturn
              ? styles.iconWrapperDanger
              : isSale
              ? styles.iconWrapperDebit
              : isReturn
              ? styles.iconWrapperReturn
              : styles.iconWrapperCredit
          ]}
        >
          {isChequeReturn ? (
            <AlertTriangle size={16} color={Colors.danger} />
          ) : isSale ? (
            <ArrowUpRight size={16} color={Colors.clay} />
          ) : isReturn ? (
            <RotateCcw size={16} color={Colors.leafDark} />
          ) : (
            <ArrowDownLeft size={16} color={Colors.success} />
          )}
        </View>

        <View style={styles.metaColumn}>
          <View style={styles.refRow}>
            <Text style={styles.refText} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {entry.ref}
            </Text>
            <View
              style={[
                styles.typeBadge,
                isChequeReturn
                  ? styles.typeBadgeDanger
                  : isSale
                  ? styles.typeBadgeDebit
                  : isReturn
                  ? styles.typeBadgeReturn
                  : isBouncedPayment
                  ? styles.typeBadgeWarning
                  : styles.typeBadgeCredit
              ]}
            >
              <Text
                style={[
                  styles.typeBadgeText,
                  isChequeReturn
                    ? styles.typeBadgeTextDanger
                    : isSale
                    ? styles.typeBadgeTextDebit
                    : isReturn
                    ? styles.typeBadgeTextReturn
                    : isBouncedPayment
                    ? styles.typeBadgeTextWarning
                    : styles.typeBadgeTextCredit
                ]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.15}
              >
                {badgeLabel}
              </Text>
            </View>
          </View>

          <Text style={styles.descText} numberOfLines={2}>
            {entry.description}
            {entry.paymentMethod ? ` • ${entry.paymentMethod.toUpperCase()}` : ""}
          </Text>

          <Text style={styles.dateText}>{formatDateTimeLK(entry.date)}</Text>
        </View>
      </View>

      <View style={styles.amountColumn}>
        {isDebit && (
          <Text
            style={[styles.debitAmount, isChequeReturn && { color: Colors.danger }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            maxFontSizeMultiplier={1.2}
          >
            +{formatLKR(entry.debit)}
          </Text>
        )}

        {isCredit && (
          <Text
            style={styles.creditAmount}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            maxFontSizeMultiplier={1.2}
          >
            -{formatLKR(entry.credit)}
          </Text>
        )}

        <View style={styles.balanceRow}>
          <Text style={styles.balanceLabel} maxFontSizeMultiplier={1.15}>BAL: </Text>
          <Text
            style={[
              styles.balanceValue,
              entry.balance > 0 ? styles.balanceDebt : styles.balanceZero
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            maxFontSizeMultiplier={1.2}
          >
            {formatLKR(entry.balance)}
          </Text>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.base,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.slatewash
  },
  leftColumn: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    marginRight: Spacing.md
  },
  iconWrapper: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: "center",
    alignItems: "center",
    marginRight: Spacing.sm
  },
  iconWrapperDebit: {
    backgroundColor: Colors.clayLight
  },
  iconWrapperDanger: {
    backgroundColor: Colors.dangerLight
  },
  iconWrapperReturn: {
    backgroundColor: Colors.leafLight
  },
  iconWrapperCredit: {
    backgroundColor: Colors.successLight
  },
  chequeReturnContainer: {
    backgroundColor: "#fef2f2"
  },
  metaColumn: {
    flex: 1
  },
  refRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 4
  },
  refText: {
    fontSize: Typography.sm,
    fontWeight: "800",
    color: Colors.ink
  },
  typeBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: BorderRadius.sm
  },
  typeBadgeText: {
    fontSize: 9,
    fontWeight: "800"
  },
  typeBadgeDebit: {
    backgroundColor: Colors.clayLight
  },
  typeBadgeTextDebit: {
    fontSize: 9,
    fontWeight: "800",
    color: Colors.clay
  },
  typeBadgeDanger: {
    backgroundColor: Colors.dangerLight
  },
  typeBadgeTextDanger: {
    fontSize: 9,
    fontWeight: "800",
    color: Colors.danger
  },
  typeBadgeReturn: {
    backgroundColor: Colors.leafLight
  },
  typeBadgeTextReturn: {
    fontSize: 9,
    fontWeight: "800",
    color: Colors.leafDark
  },
  typeBadgeWarning: {
    backgroundColor: Colors.warningLight
  },
  typeBadgeTextWarning: {
    fontSize: 9,
    fontWeight: "800",
    color: "#92400e"
  },
  typeBadgeCredit: {
    backgroundColor: Colors.successLight
  },
  typeBadgeTextCredit: {
    fontSize: 9,
    fontWeight: "800",
    color: Colors.success
  },
  descText: {
    fontSize: Typography.xs,
    color: Colors.textSecondary,
    marginTop: 2
  },
  dateText: {
    fontSize: 10,
    color: Colors.textMuted,
    marginTop: 2
  },
  amountColumn: {
    alignItems: "flex-end",
    flexShrink: 0,
    maxWidth: "42%"
  },
  debitAmount: {
    fontSize: Typography.sm,
    fontWeight: "800",
    color: Colors.clay
  },
  creditAmount: {
    fontSize: Typography.sm,
    fontWeight: "800",
    color: Colors.success
  },
  balanceRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 4
  },
  balanceLabel: {
    fontSize: 9,
    fontWeight: "700",
    color: Colors.textMuted
  },
  balanceValue: {
    fontSize: Typography.xs,
    fontWeight: "700"
  },
  balanceDebt: {
    color: Colors.danger
  },
  balanceZero: {
    color: Colors.textSecondary
  }
});
