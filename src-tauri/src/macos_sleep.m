#import <Foundation/Foundation.h>
#import <IOKit/pwr_mgt/IOPMLib.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>

static const int32_t SF_SLEEP_LOCK_KIND_SYSTEM_IDLE = 0;
static const int32_t SF_SLEEP_LOCK_KIND_DISPLAY = 1;

static void sf_sleep_write_error(char *buf, int buf_len, const char *prefix, IOReturn code) {
  if (buf == NULL || buf_len <= 0) {
    return;
  }
  snprintf(buf, (size_t)buf_len, "%s (IOReturn=0x%08x)", prefix, (unsigned int)code);
}

bool sf_macos_sleep_acquire(int32_t kind,
                            const char *reason,
                            uint32_t *out_assertion_id,
                            char *error_buf,
                            int error_buf_len) {
  if (error_buf != NULL && error_buf_len > 0) {
    error_buf[0] = '\0';
  }
  if (out_assertion_id == NULL) {
    if (error_buf != NULL && error_buf_len > 0) {
      snprintf(error_buf, (size_t)error_buf_len, "out_assertion_id is null");
    }
    return false;
  }

  CFStringRef assertion_type = NULL;
  if (kind == SF_SLEEP_LOCK_KIND_SYSTEM_IDLE) {
    assertion_type = kIOPMAssertionTypePreventUserIdleSystemSleep;
  } else if (kind == SF_SLEEP_LOCK_KIND_DISPLAY) {
    assertion_type = kIOPMAssertionTypePreventUserIdleDisplaySleep;
  } else {
    if (error_buf != NULL && error_buf_len > 0) {
      snprintf(error_buf, (size_t)error_buf_len, "Unknown sleep lock kind: %d", kind);
    }
    return false;
  }

  NSString *reasonStr =
      (reason != NULL && reason[0] != '\0')
          ? [NSString stringWithUTF8String:reason]
          : @"KlingKrunk workflow run in progress";
  if (reasonStr == nil) {
    reasonStr = @"KlingKrunk workflow run in progress";
  }

  IOPMAssertionID assertion_id = kIOPMNullAssertionID;
  IOReturn res = IOPMAssertionCreateWithName(
      assertion_type,
      kIOPMAssertionLevelOn,
      (__bridge CFStringRef)reasonStr,
      &assertion_id);
  if (res != kIOReturnSuccess) {
    sf_sleep_write_error(error_buf, error_buf_len, "IOPMAssertionCreateWithName failed", res);
    return false;
  }

  *out_assertion_id = (uint32_t)assertion_id;
  return true;
}

bool sf_macos_sleep_release(uint32_t assertion_id,
                            char *error_buf,
                            int error_buf_len) {
  if (error_buf != NULL && error_buf_len > 0) {
    error_buf[0] = '\0';
  }
  if (assertion_id == kIOPMNullAssertionID) {
    return true;
  }
  IOReturn res = IOPMAssertionRelease((IOPMAssertionID)assertion_id);
  if (res != kIOReturnSuccess) {
    sf_sleep_write_error(error_buf, error_buf_len, "IOPMAssertionRelease failed", res);
    return false;
  }
  return true;
}
