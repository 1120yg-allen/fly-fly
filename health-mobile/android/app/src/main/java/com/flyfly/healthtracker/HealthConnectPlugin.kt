package com.flyfly.healthtracker

import android.content.Intent
import android.net.Uri
import androidx.activity.result.ActivityResult
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.aggregate.AggregateMetric
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.BloodGlucoseRecord
import androidx.health.connect.client.records.BloodPressureRecord
import androidx.health.connect.client.records.BodyTemperatureRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HydrationRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.request.AggregateGroupByPeriodRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.Period
import java.time.ZoneId
import kotlin.reflect.KClass

/**
 * 唯讀存取 Android 的 Health Connect：只讀取健康紀錄 App 會用到的項目，不寫入任何資料。
 * 回傳格式和 iOS 的 HealthKitPlugin 相同（時間為毫秒），由 JS（integrations.js 的 nativeHealthToImport）轉成紀錄。
 */
@CapacitorPlugin(name = "HealthConnect")
class HealthConnectPlugin : Plugin() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val provider = "com.google.android.apps.healthdata"

    private val readTypes: Map<String, KClass<out Record>> = mapOf(
        "steps" to StepsRecord::class,
        "exercise" to ExerciseSessionRecord::class,
        "water" to HydrationRecord::class,
        "heart" to RestingHeartRateRecord::class,
        "sleep" to SleepSessionRecord::class,
        "weight" to WeightRecord::class,
        "bp" to BloodPressureRecord::class,
        "glucose" to BloodGlucoseRecord::class,
        "temp" to BodyTemperatureRecord::class,
    )
    private val permissions = readTypes.values.map { HealthPermission.getReadPermission(it) }.toSet()

    private fun sdkStatus() = HealthConnectClient.getSdkStatus(context, provider)

    /** available：可以使用；update：需要安裝或更新 Health Connect；unavailable：這支手機不支援 */
    @PluginMethod
    fun getStatus(call: PluginCall) {
        val value = when (sdkStatus()) {
            HealthConnectClient.SDK_AVAILABLE -> "available"
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED -> "update"
            else -> "unavailable"
        }
        call.resolve(JSObject().put("value", value))
    }

    /** 開啟 Play 商店的 Health Connect 頁面（Android 13 以下需要另外安裝） */
    @PluginMethod
    fun openStore(call: PluginCall) {
        val market = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$provider&url=healthconnect%3A%2F%2Fonboarding")).apply {
            setPackage("com.android.vending")
            putExtra("overlay", true)
            putExtra("callerId", context.packageName)
        }
        try {
            activity.startActivity(market)
        } catch (e: Exception) {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$provider")))
        }
        call.resolve()
    }

    /** 跳出 Health Connect 的授權畫面；已經全部授權時直接回傳 */
    @PluginMethod
    fun requestAuthorization(call: PluginCall) {
        if (sdkStatus() != HealthConnectClient.SDK_AVAILABLE) {
            call.reject("這支手機目前無法使用 Health Connect")
            return
        }
        scope.launch {
            try {
                val granted = HealthConnectClient.getOrCreate(context).permissionController.getGrantedPermissions()
                if (granted.containsAll(permissions)) {
                    call.resolve(JSObject().put("value", true))
                } else {
                    val intent = PermissionController.createRequestPermissionResultContract(provider).createIntent(context, permissions)
                    startActivityForResult(call, intent, "permissionResult")
                }
            } catch (e: Exception) {
                call.reject(e.message ?: "無法取得授權")
            }
        }
    }

    @ActivityCallback
    private fun permissionResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        scope.launch {
            try {
                val granted = HealthConnectClient.getOrCreate(context).permissionController.getGrantedPermissions()
                call.resolve(JSObject().put("value", granted.any { it in permissions }))
            } catch (e: Exception) {
                call.reject(e.message ?: "無法取得授權")
            }
        }
    }

    /** 讀取最近 days 天；沒有授權的項目會略過並記在 errors */
    @PluginMethod
    fun readData(call: PluginCall) {
        if (sdkStatus() != HealthConnectClient.SDK_AVAILABLE) {
            call.reject("這支手機目前無法使用 Health Connect")
            return
        }
        val days = (call.getInt("days") ?: 90).coerceIn(1, 3650)
        val client = HealthConnectClient.getOrCreate(context)
        scope.launch {
            val zone = ZoneId.systemDefault()
            val startLocal = LocalDate.now().minusDays(days.toLong()).atStartOfDay()
            val endLocal = LocalDateTime.now()
            val start = startLocal.atZone(zone).toInstant()
            val end = Instant.now()
            val out = JSObject()
            val errors = JSArray()
            val granted = try {
                client.permissionController.getGrantedPermissions()
            } catch (e: Exception) {
                call.reject(e.message ?: "無法讀取 Health Connect")
                return@launch
            }

            suspend fun section(key: String, block: suspend () -> JSArray) {
                if (HealthPermission.getReadPermission(readTypes.getValue(key)) !in granted) return
                try {
                    out.put(key, block())
                } catch (e: Exception) {
                    errors.put("$key: ${e.message}")
                }
            }
            val ms = { t: Instant -> t.toEpochMilli() }

            // 每日加總／平均：Health Connect 會依資料來源優先順序合併，不會重複計算
            section("steps") { daily(client, StepsRecord.COUNT_TOTAL, startLocal, endLocal, zone) { it.toDouble() } }
            section("exercise") { daily(client, ExerciseSessionRecord.EXERCISE_DURATION_TOTAL, startLocal, endLocal, zone) { it.toMinutes().toDouble() } }
            section("water") { daily(client, HydrationRecord.VOLUME_TOTAL, startLocal, endLocal, zone) { it.inMilliliters } }
            section("heart") { daily(client, RestingHeartRateRecord.BPM_AVG, startLocal, endLocal, zone) { it.toDouble() } }

            section("weight") {
                JSArray().apply { readAll(client, WeightRecord::class, start, end).forEach { put(JSArray().put(ms(it.time)).put(it.weight.inKilograms)) } }
            }
            section("bp") {
                JSArray().apply {
                    readAll(client, BloodPressureRecord::class, start, end).forEach {
                        put(JSArray().put(ms(it.time)).put(it.systolic.inMillimetersOfMercury).put(it.diastolic.inMillimetersOfMercury))
                    }
                }
            }
            section("glucose") {
                JSArray().apply { readAll(client, BloodGlucoseRecord::class, start, end).forEach { put(JSArray().put(ms(it.time)).put(it.level.inMilligramsPerDeciliter)) } }
            }
            section("temp") {
                JSArray().apply { readAll(client, BodyTemperatureRecord::class, start, end).forEach { put(JSArray().put(ms(it.time)).put(it.temperature.inCelsius)) } }
            }
            // 睡眠：有分期時只取「睡著」的階段，沒有分期時用整段時間；附上來源，由 JS 依來源取最大值
            section("sleep") {
                val asleep = setOf(
                    SleepSessionRecord.STAGE_TYPE_SLEEPING, SleepSessionRecord.STAGE_TYPE_LIGHT,
                    SleepSessionRecord.STAGE_TYPE_DEEP, SleepSessionRecord.STAGE_TYPE_REM,
                )
                JSArray().apply {
                    for (s in readAll(client, SleepSessionRecord::class, start, end)) {
                        val source = s.metadata.dataOrigin.packageName
                        val parts = if (s.stages.isEmpty()) listOf(s.startTime to s.endTime)
                        else s.stages.filter { it.stage in asleep }.map { it.startTime to it.endTime }
                        for ((a, b) in parts) put(JSObject().put("start", ms(a)).put("end", ms(b)).put("source", source))
                    }
                }
            }
            out.put("errors", errors)
            call.resolve(out)
        }
    }

    private suspend fun <T : Any> daily(
        client: HealthConnectClient, metric: AggregateMetric<T>, start: LocalDateTime, end: LocalDateTime, zone: ZoneId, value: (T) -> Double,
    ): JSArray {
        val rows = JSArray()
        val groups = client.aggregateGroupByPeriod(
            AggregateGroupByPeriodRequest(setOf(metric), TimeRangeFilter.between(start, end), Period.ofDays(1)),
        )
        for (g in groups) {
            val v = g.result[metric]?.let(value) ?: continue
            if (v > 0) rows.put(JSArray().put(g.startTime.atZone(zone).toInstant().toEpochMilli()).put(v))
        }
        return rows
    }

    private suspend fun <T : Record> readAll(client: HealthConnectClient, type: KClass<T>, start: Instant, end: Instant): List<T> {
        val out = mutableListOf<T>()
        var token: String? = null
        do {
            val resp = client.readRecords(ReadRecordsRequest(type, TimeRangeFilter.between(start, end), pageToken = token))
            out += resp.records
            token = resp.pageToken
        } while (!token.isNullOrEmpty() && out.size < 20000)
        return out
    }
}
