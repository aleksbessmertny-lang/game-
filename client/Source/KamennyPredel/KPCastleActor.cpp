#include "KPCastleActor.h"

#include "Camera/CameraActor.h"
#include "Components/TextRenderComponent.h"
#include "KPMeadowActor.h"
#include "Components/SceneComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Dom/JsonObject.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/StaticMesh.h"
#include "Engine/World.h"
#include "EngineUtils.h"
#include "GameFramework/PlayerController.h"
#include "HttpModule.h"
#include "Interfaces/IHttpResponse.h"
#include "Materials/MaterialInterface.h"
#include "Misc/CommandLine.h"
#include "Misc/ConfigCacheIni.h"
#include "Misc/FileHelper.h"
#include "Misc/Guid.h"
#include "Misc/Paths.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "Styling/CoreStyle.h"
#include "TimerManager.h"
#include "UnrealClient.h"
#include "Widgets/Layout/SBorder.h"
#include "Components/InputComponent.h"
#include "InputCoreTypes.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SWrapBox.h"
#include "Widgets/SBoxPanel.h"
#include "Widgets/Text/STextBlock.h"

DEFINE_LOG_CATEGORY_STATIC(LogKP, Log, All);

namespace
{
	const float PollSeconds = 2.f;
	const float RetrySeconds = 3.f;

	FString AccountFile()
	{
		return FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("kp_account.json"));
	}

	/** Чем выше уровень, тем выше постройка. */
	float LevelScale(int32 Level)
	{
		return 1.f + 0.18f * FMath::Clamp(Level - 1, 0, 9);
	}
}

AKPCastleActor::AKPCastleActor()
{
	PrimaryActorTick.bCanEverTick = false;
	USceneComponent* Root = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
	Root->SetMobility(EComponentMobility::Movable);
	SetRootComponent(Root);
}

// ---------------------------------------------------------------- вид

void AKPCastleActor::UseStartLayout()
{
	// Как на сервере в начале игры: на своей земле стоит только главный замок. Нужно для вида в редакторе.
	Buildings.Reset();
	FKPBuilding Keep;
	Keep.Id = TEXT("b1"); Keep.Type = TEXT("keep"); Keep.Name = TEXT("Главный замок");
	Keep.X = 42; Keep.Y = 42; Keep.Size = 4;
	Buildings.Add(Keep);
}

void AKPCastleActor::OnConstruction(const FTransform& Transform)
{
	Super::OnConstruction(Transform);
	UWorld* World = GetWorld();
	if (World && World->IsGameWorld())
	{
		return; // в игре постройки ставит BeginPlay и ответы сервера
	}
	bInConstruction = true;
	UseStartLayout();
	Rebuild();
	bInConstruction = false;
}

FVector AKPCastleActor::CellCenter(int32 X, int32 Y) const
{
	// Клетка (0,0) — дальний левый угол поля, если смотреть от ворот.
	const float OX = -GridHeight * CellSize / 2 + CellSize / 2;
	const float OY = -GridWidth * CellSize / 2 + CellSize / 2;
	return FVector(OX + Y * CellSize, OY + X * CellSize, 0.f);
}

FVector AKPCastleActor::BuildingCenter(const FKPBuilding& B) const
{
	// x, y у здания — левая верхняя клетка; здание занимает Size×Size клеток
	const float Shift = (B.Size - 1) * CellSize / 2;
	return CellCenter(B.X, B.Y) + FVector(Shift, Shift, 0.f);
}

FString AKPCastleActor::TimeText(double Minutes) const
{
	const int32 Sec = FMath::RoundToInt32(Minutes * 60.0);
	if (Sec < 60) { return FString::Printf(TEXT("%d с"), Sec); }
	return FString::Printf(TEXT("%d мин"), FMath::RoundToInt32(Minutes));
}

UStaticMeshComponent* AKPCastleActor::Part(UStaticMesh* Mesh, const FVector& BottomCenter, const FVector& Size, const TCHAR* Material)
{
	UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
	C->CreationMethod = bInConstruction ? EComponentCreationMethod::UserConstructionScript : EComponentCreationMethod::Instance;
	C->SetMobility(EComponentMobility::Movable);
	C->SetStaticMesh(Mesh);
	C->SetupAttachment(GetRootComponent());
	// Фигуры движка имеют сторону 100 см и стоят центром в начале координат.
	C->SetRelativeLocation(BottomCenter + FVector(0, 0, Size.Z / 2));
	C->SetRelativeScale3D(Size / 100.f);
	const FString Path = FString::Printf(TEXT("/Game/Materials/MI_%s.MI_%s"), Material, Material);
	if (UMaterialInterface* M = LoadObject<UMaterialInterface>(nullptr, *Path))
	{
		C->SetMaterial(0, M);
	}
	C->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
	C->SetCollisionResponseToAllChannels(ECR_Block);
	if (!PartTag.IsNone()) { C->ComponentTags.Add(PartTag); }
	C->RegisterComponent();
	if (!PartOwnerId.IsEmpty())
	{
		PartOwners.Add(C, PartOwnerId);
	}
	return C;
}

UStaticMeshComponent* AKPCastleActor::PartAt(UStaticMesh* Mesh, const FVector& Center, const FVector& Size, const FRotator& Rot, const TCHAR* Material)
{
	UStaticMeshComponent* C = Part(Mesh, Center - FVector(0, 0, Size.Z / 2), Size, Material);
	C->SetRelativeRotation(Rot);
	return C;
}

namespace
{
	const TCHAR* LogTints[] = { TEXT("log_a"), TEXT("log_b"), TEXT("log_c") };
	const TCHAR* PlankTints[] = { TEXT("plank_a"), TEXT("plank_b"), TEXT("plank_c") };
	/** Устойчивый «случайный» оттенок: одно и то же бревно всегда одного цвета. */
	int32 Tint3(int32 A, int32 B) { return FMath::Abs((A * 7919 + B * 104729 + A * B * 31) % 3); }
}

void AKPCastleActor::LogX(float X, float Y, float Z, float Len, float D, int32 Tint)
{
	PartAt(CylMesh, FVector(X, Y, Z), FVector(D, D, Len), FRotator(90, 0, 0), LogTints[Tint % 3]);
}

void AKPCastleActor::LogY(float X, float Y, float Z, float Len, float D, int32 Tint)
{
	PartAt(CylMesh, FVector(X, Y, Z), FVector(D, D, Len), FRotator(0, 0, 90), LogTints[Tint % 3]);
}

/** Сруб: венцы из брёвен с выпусками по углам. Возвращает высоту верха стен. */
float AKPCastleActor::LogWalls(float X, float Y, float Z, float SX, float SY, float H, float D)
{
	const int32 N = FMath::Max(2, FMath::RoundToInt(H / D));
	const float Over = D * 1.2f;
	for (int32 i = 0; i < N; ++i)
	{
		const float ZL = Z + D / 2 + i * D;
		LogX(X, Y - SY / 2, ZL, SX + Over * 2, D, Tint3(i, 1));
		LogX(X, Y + SY / 2, ZL, SX + Over * 2, D, Tint3(i, 2));
		LogY(X - SX / 2, Y, ZL + D / 2, SY + Over * 2, D, Tint3(i, 3));
		LogY(X + SX / 2, Y, ZL + D / 2, SY + Over * 2, D, Tint3(i, 4));
	}
	// Тёмная сердцевина, чтобы между брёвнами не просвечивало.
	Box(X, Y, Z, SX - D * 0.6f, SY - D * 0.6f, N * D, TEXT("log_dark"));
	return Z + N * D + D / 2;
}

/** Двускатная тесовая крыша с бревенчатыми фронтонами. */
void AKPCastleActor::Gable(float X, float Y, float Z, float SX, float SY, float Rise, bool bRidgeAlongX, float D)
{
	const float Span = bRidgeAlongX ? SY : SX;   // поперёк конька
	const float Len = bRidgeAlongX ? SX : SY;    // вдоль конька
	const float Ov = 34.f;
	// фронтоны: брёвна, которые укорачиваются к коньку
	const int32 N = FMath::Max(1, FMath::FloorToInt(Rise / D));
	for (int32 i = 0; i < N; ++i)
	{
		const float L = Span * (1.f - (i + 0.5f) / N);
		const float ZL = Z + i * D + D / 2;
		for (int32 s = -1; s <= 1; s += 2)
		{
			if (bRidgeAlongX) { LogY(X + s * Len / 2, Y, ZL, L, D, Tint3(i, 5 + s)); }
			else { LogX(X, Y + s * Len / 2, ZL, L, D, Tint3(i, 5 + s)); }
		}
	}
	// скаты из досок: каждая доска своего оттенка
	const float Half = Span / 2 + Ov;
	const float Angle = FMath::RadiansToDegrees(FMath::Atan2(Rise, Span / 2));
	const float Slope = Half / FMath::Cos(FMath::DegreesToRadians(Angle));
	const float PlankW = 36.f;
	const int32 Planks = FMath::Max(1, FMath::RoundToInt((Len + Ov * 2) / PlankW));
	const float Step = (Len + Ov * 2) / Planks;
	const float ZMid = Z + Rise - Half * FMath::Tan(FMath::DegreesToRadians(Angle)) / 2 + 12;
	for (int32 i = 0; i < Planks; ++i)
	{
		const float Along = -(Len / 2 + Ov) + Step * (i + 0.5f);
		for (int32 s = -1; s <= 1; s += 2)
		{
			const TCHAR* M = PlankTints[Tint3(i, 9 + s)];
			if (bRidgeAlongX)
			{
				PartAt(CubeMesh, FVector(X + Along, Y + s * Half / 2, ZMid), FVector(Step - 3, Slope, 10), FRotator(0, 0, s * Angle), M);
			}
			else
			{
				PartAt(CubeMesh, FVector(X + s * Half / 2, Y + Along, ZMid), FVector(Slope, Step - 3, 10), FRotator(-s * Angle, 0, 0), M);
			}
		}
	}
	// охлупень: бревно по коньку
	if (bRidgeAlongX) { LogX(X, Y, Z + Rise + 16, Len + Ov * 2 + 20, 22, 1); }
	else { LogY(X, Y, Z + Rise + 16, Len + Ov * 2 + 20, 22, 1); }
}

/** Ставит готовую модель из Blender (client/Models). Возвращает false, если модели в проекте нет. */
namespace
{
	UStaticMesh* LoadModel(const TCHAR* Name)
	{
		const FString Path = FString::Printf(TEXT("/Game/Models/%s/%s/StaticMeshes/%s.%s"), Name, Name, Name, Name);
		return LoadObject<UStaticMesh>(nullptr, *Path, nullptr, LOAD_NoWarn | LOAD_Quiet);
	}
}

bool AKPCastleActor::HasModel(const TCHAR* Name) const
{
	return LoadModel(Name) != nullptr;
}

bool AKPCastleActor::Model(const TCHAR* Name, float X, float Y, float Z, const FVector& Scale, float Yaw)
{
	UStaticMesh* Mesh = LoadModel(Name);
	if (!Mesh)
	{
		return false;
	}
	UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
	C->CreationMethod = bInConstruction ? EComponentCreationMethod::UserConstructionScript : EComponentCreationMethod::Instance;
	C->SetMobility(EComponentMobility::Movable);
	C->SetStaticMesh(Mesh);
	C->SetupAttachment(GetRootComponent());
	C->SetRelativeLocation(FVector(X, Y, Z));
	C->SetRelativeRotation(FRotator(0, Yaw, 0));
	C->SetRelativeScale3D(Scale);
	C->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
	C->SetCollisionResponseToAllChannels(ECR_Block);
	if (!PartTag.IsNone()) { C->ComponentTags.Add(PartTag); }
	C->RegisterComponent();
	if (!PartOwnerId.IsEmpty())
	{
		PartOwners.Add(C, PartOwnerId);
	}
	return true;
}

void AKPCastleActor::Box(float X, float Y, float Z, float SX, float SY, float SZ, const TCHAR* Material)
{
	Part(CubeMesh, FVector(X, Y, Z), FVector(SX, SY, SZ), Material);
}

void AKPCastleActor::Cyl(float X, float Y, float Z, float D, float H, const TCHAR* Material)
{
	Part(CylMesh, FVector(X, Y, Z), FVector(D, D, H), Material);
}

void AKPCastleActor::Cone(float X, float Y, float Z, float D, float H, const TCHAR* Material)
{
	Part(ConeMesh, FVector(X, Y, Z), FVector(D, D, H), Material);
}

void AKPCastleActor::LevelPips(float X, float Y, int32 Level)
{
	// Золотые кубики у переднего края клетки: сколько кубиков, такой уровень.
	const int32 N = FMath::Clamp(Level, 1, 10);
	for (int32 i = 0; i < N; ++i)
	{
		Box(X + CellSize / 2 - 22, Y - (N - 1) * 22.f + i * 44.f, 6, 26, 26, 26, TEXT("gold"));
	}
}

void AKPCastleActor::Scaffold(float X, float Y, float Half, float H)
{
	// Леса: четыре жерди и обвязка поверху — постройку сейчас улучшают.
	for (int32 sx = -1; sx <= 1; sx += 2)
	{
		for (int32 sy = -1; sy <= 1; sy += 2)
		{
			Cyl(X + sx * Half, Y + sy * Half, 0, 14, H, TEXT("wood"));
		}
		Box(X + sx * Half, Y, H - 14, 14, Half * 2, 14, TEXT("wood"));
		Box(X, Y + sx * Half, H - 14, Half * 2, 14, 14, TEXT("wood"));
	}
}

void AKPCastleActor::SelectionFrame(float X, float Y, float Half)
{
	// Золотая рамка вокруг выбранной постройки.
	for (int32 s = -1; s <= 1; s += 2)
	{
		Box(X + s * Half, Y, 6, 14, Half * 2 + 14, 10, TEXT("gold"));
		Box(X, Y + s * Half, 6, Half * 2 + 14, 14, 10, TEXT("gold"));
	}
}

void AKPCastleActor::BuildOne(const FKPBuilding& B)
{
	PartOwnerId = B.Id;
	const FVector C = BuildingCenter(B);
	const float X = C.X, Y = C.Y;
	const float K = LevelScale(B.Level);
	const float HalfB = B.Size * CellSize / 2;
	float Top = 200;

	// Сначала пробуем модель из Blender (client/Models); с уровнем она подрастает.
	// Если модели в проекте нет, ниже строится запасной вид из простых фигур.
	// Модели рассчитаны на участок 4×4 м (2×2 клетки); здание крупнее растягивается под свой участок.
	const bool bHouse = B.Type == TEXT("house");
	const float MS = (1.f + 0.07f * FMath::Clamp(B.Level - 1, 0, 9)) * (B.Type == TEXT("keep") ? 1.f : B.Size / 2.f); // модель главного замка сразу сделана на свой участок 8×8 м
	if (Model(bHouse ? TEXT("izba") : *B.Type, X - (bHouse ? 50.f : 0.f), Y, 6, FVector(MS)))
	{
		Top = 400 * MS;
	}
	else if (!bHouse && B.Type != TEXT("farm") && B.Type != TEXT("mill") && B.Type != TEXT("bakery") && B.Type != TEXT("warehouse")
		&& B.Type != TEXT("barracks") && Model(TEXT("izba"), X - 50.f * MS, Y, 6, FVector(MS)))
	{
		// для этого здания своей модели ещё нет: временно стоит изба
		Top = 400 * MS;
	}
	else if (B.Type == TEXT("farm"))
	{
		// полоса ржи со снопами и сарай для молотьбы
		Box(X - 40, Y, 6, 230, 340, 26, TEXT("field"));
		for (int32 i = 0; i < 4; ++i)
		{
			Cone(X - 100 + (i % 2) * 110, Y - 110 + (i / 2) * 200 + (i % 2) * 40, 30, 46, 70, TEXT("thatch"));
		}
		const float W = LogWalls(X + 125, Y + 60, 6, 90, 170, 80 * K);
		Gable(X + 125, Y + 60, W, 90, 170, 60, false);
		Top = W + 80;
	}
	else if (B.Type == TEXT("mill"))
	{
		// мельница-столбовка: сруб, шатёр и крылья
		const float W = LogWalls(X, Y, 6, 190, 190, 280 * K);
		Cone(X, Y, W, 300, 170, TEXT("plank_c"));
		Box(X + 118, Y, W - 90, 12, 380, 34, TEXT("plank_a"));
		Box(X + 118, Y, W - 263, 12, 34, 380, TEXT("plank_a"));
		Cyl(X + 110, Y, W - 90, 26, 26, TEXT("log_dark"));
		Top = W + 180;
	}
	else if (B.Type == TEXT("bakery"))
	{
		// пекарня: изба и большая белёная печная труба
		const float W = LogWalls(X, Y - 20, 6, 230, 250, 130 * K);
		Gable(X, Y - 20, W, 230, 250, 120, true);
		Cyl(X - 40, Y + 60, 6, 80, W + 150, TEXT("plaster"));
		Cone(X - 40, Y + 60, W + 156, 100, 50, TEXT("plank_c"));
		Top = W + 210;
	}
	else if (B.Type == TEXT("warehouse"))
	{
		// склад: длинный амбар с широкими воротами
		const float W = LogWalls(X, Y, 6, 250, 320, 170 * K);
		Gable(X, Y, W, 250, 320, 110, false);
		Box(X + 128, Y, 6, 10, 130, 140, TEXT("plank_c"));
		Top = W + 120;
	}
	else if (B.Type == TEXT("house"))
	{
		// изба с крыльцом и трубой
		const float W = LogWalls(X - 20, Y, 6, 210, 250, 130 * K);
		Gable(X - 20, Y, W, 210, 250, 130, true);
		Box(X + 115, Y + 60, 6, 70, 90, 40, TEXT("plank_a"));
		Box(X + 115, Y + 60, 150, 90, 110, 10, TEXT("plank_b"));
		Cyl(X + 145, Y + 20, 40, 12, 112, TEXT("log_b"));
		Cyl(X + 145, Y + 100, 40, 12, 112, TEXT("log_b"));
		Box(X - 60, Y - 50, W + 60, 34, 34, 120, TEXT("stone_dark"));
		Top = W + 150;
	}
	else if (B.Type == TEXT("barracks"))
	{
		// казарма: длинный сруб и стяг
		const float W = LogWalls(X, Y, 6, 320, 220, 180 * K);
		Gable(X, Y, W, 320, 220, 110, true);
		Cyl(X + 150, Y - 150, 6, 10, W + 200, TEXT("log_c"));
		Box(X + 150, Y - 110, W + 140, 4, 80, 50, TEXT("flag"));
		Top = W + 210;
	}
	else
	{
		// Незнакомая постройка: сервер знает больше клиента, покажем хотя бы сруб.
		Top = LogWalls(X, Y, 6, 240, 240, 180 * K);
	}

	LevelPips(X + HalfB - CellSize / 2, Y, B.Level);
	if (B.bUpgrading)
	{
		Scaffold(X, Y, HalfB - 14, Top + 60);
	}
	if (B.Id == SelectedId)
	{
		SelectionFrame(X, Y, HalfB - 8);
	}
	PartOwnerId.Reset();
}

void AKPCastleActor::BuildWalls(int32 WallLevel, int32 GateLevel, bool bWallUp, bool bGateUp)
{
	const float Half = GridWidth * CellSize / 2 + 200;
	const float WallT = 120;
	const float WallH = 340 * LevelScale(WallLevel);
	const float Gap = 500;
	const float Seg = Half - Gap / 2;
	FString WallId, GateId;
	for (const FKPBuilding& B : Buildings)
	{
		if (B.Type == TEXT("wall")) { WallId = B.Id; }
		if (B.Type == TEXT("gate")) { GateId = B.Id; }
	}
	PartOwnerId = WallId;

	// Если в проекте есть модели из Blender (Models/walls.py), стена собирается из них:
	// участки по 4 м, башни на углах, воротная башня. У моделей наружная сторона смотрит в +X.
	const bool bModels = HasModel(TEXT("wall")) && HasModel(TEXT("tower")) && HasModel(TEXT("gate"));
	if (bModels)
	{
		const float KW = LevelScale(WallLevel);
		const float KG = LevelScale(GateLevel);
		const float GateW = 460.f;
		for (int32 i = 0; i < 7; ++i)
		{
			const float O = -1200.f + i * 400.f;
			Model(TEXT("wall"), -Half, O, 0, FVector(1, 1, KW), 180);
			Model(TEXT("wall"), O, Half, 0, FVector(1, 1, KW), 90);
			Model(TEXT("wall"), O, -Half, 0, FVector(1, 1, KW), -90);
		}
		// сторона с воротами: по три участка слева и справа, чуть сжатые по длине
		const float SideLen = Half - GateW / 2;
		const float K = SideLen / 1200.f;
		for (int32 s = -1; s <= 1; s += 2)
		{
			for (int32 i = 0; i < 3; ++i)
			{
				Model(TEXT("wall"), Half, s * (GateW / 2 + (i + 0.5f) * 400.f * K), 0, FVector(1, K, KW), 0);
			}
		}
		for (int32 sx = -1; sx <= 1; sx += 2)
		{
			for (int32 sy = -1; sy <= 1; sy += 2)
			{
				Model(TEXT("tower"), sx * Half, sy * Half, 0, FVector(1, 1, KW), 0);
				if (bWallUp)
				{
					Scaffold(sx * Half, sy * Half, 250, 760 * KW);
				}
			}
		}
		if (WallId == SelectedId && !WallId.IsEmpty())
		{
			SelectionFrame(0, 0, Half + 130);
		}
		PartOwnerId = GateId;
		Model(TEXT("gate"), Half, 0, 0, FVector(1, 1, KG), 0);
		if (bGateUp)
		{
			Scaffold(Half, 0, 300, 800 * KG);
		}
		if (GateId == SelectedId && !GateId.IsEmpty())
		{
			SelectionFrame(Half, 0, 320);
		}
		PartOwnerId.Reset();
		for (int32 i = 0; i < FMath::Clamp(WallLevel, 1, 10); ++i)
		{
			Box(Half + 260, -GateW / 2 - 260 - i * 44.f, 0, 26, 26, 26, TEXT("gold"));
		}
		for (int32 i = 0; i < FMath::Clamp(GateLevel, 1, 10); ++i)
		{
			Box(Half + 260, GateW / 2 + 260 + i * 44.f, 0, 26, 26, 26, TEXT("gold"));
		}
		return;
	}

	// Запасной вид из простых фигур, если моделей нет.
	// Стена-городня: венцы из длинных брёвен и тесовая кровля боевого хода.
	const float LD = 42.f;
	const int32 Rows = FMath::Max(3, FMath::RoundToInt(WallH / LD));
	auto WallAlongY = [&](float WX, float WY, float Len)
	{
		for (int32 i = 0; i < Rows; ++i)
		{
			LogY(WX - 30, WY, LD / 2 + i * LD, Len, LD, Tint3(i, (int32)WX + 11));
			LogY(WX + 30, WY, LD / 2 + i * LD, Len, LD, Tint3(i, (int32)WX + 12));
		}
		Box(WX, WY, 0, 40, Len, Rows * LD, TEXT("log_dark"));
		Gable(WX, WY, Rows * LD + 40, 150, Len - 60, 46, false, 23);
		Box(WX, WY, Rows * LD, 110, Len, 8, TEXT("plank_c"));
	};
	auto WallAlongX = [&](float WX, float WY, float Len)
	{
		for (int32 i = 0; i < Rows; ++i)
		{
			LogX(WX, WY - 30, LD / 2 + i * LD, Len, LD, Tint3(i, (int32)WY + 13));
			LogX(WX, WY + 30, LD / 2 + i * LD, Len, LD, Tint3(i, (int32)WY + 14));
		}
		Box(WX, WY, 0, Len, 40, Rows * LD, TEXT("log_dark"));
		Gable(WX, WY, Rows * LD + 40, Len - 60, 150, 46, true, 23);
		Box(WX, WY, Rows * LD, Len, 110, 8, TEXT("plank_c"));
	};
	WallAlongY(-Half, 0, Half * 2);
	WallAlongX(0, -Half, Half * 2);
	WallAlongX(0, Half, Half * 2);
	WallAlongY(Half, -(Gap / 2 + Seg / 2), Seg);
	WallAlongY(Half, (Gap / 2 + Seg / 2), Seg);

	// Угловые башни-срубы под шатром.
	for (int32 sx = -1; sx <= 1; sx += 2)
	{
		for (int32 sy = -1; sy <= 1; sy += 2)
		{
			const float TW = LogWalls(sx * Half, sy * Half, 0, 300, 300, WallH + 260, LD);
			Box(sx * Half, sy * Half, TW - 10, 380, 380, 14, TEXT("plank_c"));
			Cone(sx * Half, sy * Half, TW, 470, 300, TEXT("plank_c"));
			if (bWallUp)
			{
				Scaffold(sx * Half, sy * Half, 230, TW + 120);
			}
		}
	}

	if (WallId == SelectedId && !WallId.IsEmpty())
	{
		SelectionFrame(0, 0, Half + 90);
	}
	PartOwnerId = GateId;
	const float GateH = 340 * LevelScale(GateLevel);
	// Воротная башня: широкий сруб, проём со створками, шатёр.
	const float GW = LogWalls(Half, 0, 0, 340, Gap + 60, GateH + 300, LD);
	Gable(Half, 0, GW, 340, Gap + 60, 200, false, LD);
	Box(Half + 176, 0, 0, 14, 300, GateH - 40, TEXT("plank_a"));
	Box(Half + 180, 0, 0, 10, 12, GateH - 40, TEXT("log_dark"));
	if (bGateUp)
	{
		Scaffold(Half + 40, 0, 330, GW + 120);
	}
	if (GateId == SelectedId && !GateId.IsEmpty())
	{
		SelectionFrame(Half + 20, 0, 400);
	}
	PartOwnerId.Reset();
	// Уровни стены и ворот — кубики перед воротами, слева и справа.
	for (int32 i = 0; i < FMath::Clamp(WallLevel, 1, 10); ++i)
	{
		Box(Half + 160, -Gap / 2 - 260 - i * 44.f, 0, 26, 26, 26, TEXT("gold"));
	}
	for (int32 i = 0; i < FMath::Clamp(GateLevel, 1, 10); ++i)
	{
		Box(Half + 160, Gap / 2 + 260 + i * 44.f, 0, 26, 26, 26, TEXT("gold"));
	}
}

void AKPCastleActor::Rebuild()
{
	if (!CubeMesh)
	{
		CubeMesh = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cube.Cube"));
		CylMesh = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cylinder.Cylinder"));
		ConeMesh = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cone.Cone"));
	}

	TArray<UStaticMeshComponent*> Old;
	GetComponents<UStaticMeshComponent>(Old);
	for (UStaticMeshComponent* C : Old)
	{
		if (C->ComponentTags.Num() == 0) { C->DestroyComponent(); } // бойцы, местность и карта живут своей жизнью
	}
	PartOwners.Reset();

	for (const FKPBuilding& B : Buildings)
	{
		if (B.X < 0 || B.Y < 0 || B.Type == TEXT("wall") || B.Type == TEXT("gate")) { continue; }
		if (B.Type == TEXT("road") || B.Type == TEXT("moat") || B.Type == TEXT("pit"))
		{
			// дорога, ров и волчья яма занимают одну клетку и лежат на земле
			PartOwnerId = B.Id;
			const FVector C = CellCenter(B.X, B.Y);
			if (B.Type == TEXT("road"))
			{
				Box(C.X, C.Y, 4, CellSize, CellSize, 8, TEXT("plank_b"));
			}
			else if (B.Type == TEXT("moat"))
			{
				Box(C.X, C.Y, 4, CellSize, CellSize, 6, TEXT("log_dark"));
				for (int32 s = -1; s <= 1; s += 2) { Box(C.X + s * (CellSize / 2 - 14), C.Y, 4, 28, CellSize, 26, TEXT("stone_dark")); }
			}
			else
			{
				Box(C.X, C.Y, 4, CellSize - 30, CellSize - 30, 6, TEXT("log_dark"));
				for (int32 i = 0; i < 9; ++i) { Cone(C.X - 50 + (i % 3) * 50, C.Y - 50 + (i / 3) * 50, 6, 16, 60, TEXT("wood")); }
			}
			if (B.Id == SelectedId) { SelectionFrame(C.X, C.Y, CellSize / 2 + 8); }
			PartOwnerId.Reset();
		}
		else if (B.bBuilding || B.Level <= 0)
		{
			// ещё строится: настил и леса на всём участке
			PartOwnerId = B.Id;
			const FVector C = BuildingCenter(B);
			const float H = B.Size * CellSize / 2;
			Box(C.X, C.Y, 6, H * 2 - 40, H * 2 - 40, 14, TEXT("plank_b"));
			Scaffold(C.X, C.Y, H - 20, 180 + 50 * B.Size);
			if (B.Id == SelectedId) { SelectionFrame(C.X, C.Y, H - 8); }
			PartOwnerId.Reset();
		}
		else
		{
			BuildOne(B);
		}
	}
	BuildWallCells();
	if (SelCellX >= 0 && SelCellY >= 0)
	{
		const FVector C = CellCenter(SelCellX, SelCellY);
		Box(C.X, C.Y, 6, CellSize - 30, CellSize - 30, 6, TEXT("gold"));
		SelectionFrame(C.X + CellSize / 2, C.Y + CellSize / 2, CellSize - 6);
	}
}

TCHAR AKPCastleActor::TerrainAt(int32 X, int32 Y) const
{
	const int32 Row = Y - LandFrom, Col = X - LandFrom;
	return Terrain.IsValidIndex(Row) && Col >= 0 && Col < Terrain[Row].Len() ? Terrain[Row][Col] : TEXT('.');
}

void AKPCastleActor::BuildTerrain()
{
	// Лес и скалы на своей земле: где они, решает сервер. Строить на них нельзя.
	TArray<UStaticMeshComponent*> Old;
	GetComponents<UStaticMeshComponent>(Old);
	for (UStaticMeshComponent* C : Old)
	{
		if (C->ComponentHasTag(TEXT("terrain"))) { C->DestroyComponent(); }
	}
	UStaticMesh* Trees[] = { LoadModel(TEXT("spruce1")), LoadModel(TEXT("spruce2")), LoadModel(TEXT("spruce3")) };
	UStaticMesh* Rock = LoadModel(TEXT("rock"));
	FRandomStream Rnd(7);
	for (int32 Row = 0; Row < Terrain.Num(); ++Row)
	{
		for (int32 Col = 0; Col < Terrain[Row].Len(); ++Col)
		{
			const TCHAR T = Terrain[Row][Col];
			UStaticMesh* Mesh = T == TEXT('f') ? Trees[Rnd.RandRange(0, 2)] : T == TEXT('r') ? Rock : nullptr;
			const float Yaw = Rnd.FRandRange(0.f, 360.f), K = Rnd.FRandRange(0.8f, 1.2f);
			const float JX = Rnd.FRandRange(-40.f, 40.f), JY = Rnd.FRandRange(-40.f, 40.f);
			if (!Mesh) { continue; }
			UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
			C->SetMobility(EComponentMobility::Movable);
			C->SetStaticMesh(Mesh);
			C->SetupAttachment(GetRootComponent());
			C->SetRelativeLocation(CellCenter(LandFrom + Col, LandFrom + Row) + (T == TEXT('f') ? FVector(JX, JY, 0) : FVector::ZeroVector));
			C->SetRelativeRotation(FRotator(0, Yaw, 0));
			C->SetRelativeScale3D(FVector(T == TEXT('f') ? 0.5f * K : 1.15f * K));
			C->SetCollisionEnabled(ECollisionEnabled::NoCollision); // щелчок проходит до земли, клетку считаем по ней
			C->ComponentTags.Add(TEXT("terrain"));
			C->RegisterComponent();
		}
	}
}

void AKPCastleActor::BuildWallCells()
{
	// Стену и ворота игрок ставит по клетке. Участок тянется вдоль соседних клеток стены,
	// на углах и концах встаёт башенка. Наружу смотрит та сторона, что дальше от середины земли.
	TMap<FIntPoint, const FKPBuilding*> Cells;
	for (const FKPBuilding& B : Buildings)
	{
		if ((B.Type == TEXT("wall") || B.Type == TEXT("gate")) && B.X >= 0 && B.Y >= 0) { Cells.Add(FIntPoint(B.X, B.Y), &B); }
	}
	const FVector Mid = CellCenter((LandFrom + LandTo) / 2, (LandFrom + LandTo) / 2) - FVector(CellSize / 2, CellSize / 2, 0);
	for (const TPair<FIntPoint, const FKPBuilding*>& It : Cells)
	{
		const FKPBuilding& B = *It.Value;
		const FVector C = CellCenter(B.X, B.Y);
		const bool bAlongY = Cells.Contains(FIntPoint(B.X - 1, B.Y)) || Cells.Contains(FIntPoint(B.X + 1, B.Y)); // соседи по мировой оси Y
		const bool bAlongX = Cells.Contains(FIntPoint(B.X, B.Y - 1)) || Cells.Contains(FIntPoint(B.X, B.Y + 1)); // соседи по мировой оси X
		PartOwnerId = B.Id;
		const bool bGate = B.Type == TEXT("gate");
		float Yaw = 0.f;
		if (bAlongX && !bAlongY) { Yaw = C.Y >= Mid.Y ? 90.f : -90.f; }
		else { Yaw = C.X >= Mid.X ? 0.f : 180.f; }
		bool bDrawn = false;
		if (bGate)
		{
			bDrawn = Model(TEXT("gate"), C.X, C.Y, 0, FVector(0.6f, 0.44f, 0.7f), Yaw);
		}
		else if (bAlongX != bAlongY)
		{
			bDrawn = Model(TEXT("wall"), C.X, C.Y, 0, FVector(0.85f, 0.5f, 0.85f), Yaw);
		}
		else
		{
			bDrawn = Model(TEXT("tower"), C.X, C.Y, 0, FVector(0.58f, 0.58f, 0.62f), 0.f);
		}
		if (!bDrawn)
		{
			Box(C.X, C.Y, 0, CellSize, CellSize, bGate ? 220 : 300, bGate ? TEXT("plank_a") : TEXT("log_a"));
		}
		if (B.Id == SelectedId) { SelectionFrame(C.X, C.Y, CellSize / 2 + 8); }
	}
	PartOwnerId.Reset();
}

// ---------------------------------------------------------------- игра

void AKPCastleActor::BeginPlay()
{
	Super::BeginPlay();

	UseStartLayout();
	Rebuild();

	// Камера обзора и курсор.
	if (APlayerController* PC = GetWorld()->GetFirstPlayerController())
	{
		TActorIterator<ACameraActor> Cam(GetWorld());
		if (Cam)
		{
			ViewCam = *Cam;
			PC->SetViewTarget(*Cam);
		}
		PC->bShowMouseCursor = true;
		FInputModeGameAndUI Mode;
		Mode.SetHideCursorDuringCapture(false);
		PC->SetInputMode(Mode);
		EnableInput(PC);
		if (InputComponent)
		{
			InputComponent->BindKey(EKeys::LeftMouseButton, IE_Pressed, this, &AKPCastleActor::OnClick);
			// камера: W A S D или стрелки двигают, колёсико приближает
			InputComponent->BindAxisKey(EKeys::W, this, &AKPCastleActor::PanForward);
			InputComponent->BindAxisKey(EKeys::Up, this, &AKPCastleActor::PanForward);
			InputComponent->BindAxisKey(EKeys::D, this, &AKPCastleActor::PanRight);
			InputComponent->BindAxisKey(EKeys::Right, this, &AKPCastleActor::PanRight);
			InputComponent->BindAxisKey(EKeys::MouseWheelAxis, this, &AKPCastleActor::ZoomAxis);
		}
	}

	// Надпись в левом верхнем углу.
	if (GEngine && GEngine->GameViewport)
	{
		SAssignNew(StatusRoot, SVerticalBox)
			+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Left).Padding(24)
			[
				SNew(SBorder)
				.BorderImage(FCoreStyle::Get().GetBrush("WhiteBrush"))
				.BorderBackgroundColor(FLinearColor(0.02f, 0.02f, 0.02f, 0.6f))
				.Padding(16)
				[
					SAssignNew(StatusText, STextBlock)
					.Font(FCoreStyle::GetDefaultFontStyle("Bold", 15))
					.ColorAndOpacity(FLinearColor(1.f, 0.96f, 0.86f))
				]
			]
			+ SVerticalBox::Slot().FillHeight(1.f)
			+ SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Left).Padding(24)
			[
				SNew(SBorder)
				.BorderImage(FCoreStyle::Get().GetBrush("WhiteBrush"))
				.BorderBackgroundColor(FLinearColor(0.02f, 0.02f, 0.02f, 0.6f))
				.Padding(16)
				[
					SNew(SVerticalBox)
					+ SVerticalBox::Slot().AutoHeight()
					[
						SAssignNew(PanelText, STextBlock)
						.Font(FCoreStyle::GetDefaultFontStyle("Bold", 15))
						.ColorAndOpacity(FLinearColor(1.f, 0.96f, 0.86f))
					]
					+ SVerticalBox::Slot().AutoHeight().Padding(0, 6, 0, 0)
					[
						SAssignNew(NoticeText, STextBlock)
						.Font(FCoreStyle::GetDefaultFontStyle("Regular", 14))
						.ColorAndOpacity(FLinearColor(1.f, 0.55f, 0.35f))
					]
					+ SVerticalBox::Slot().AutoHeight().Padding(0, 12, 0, 0)
					[
						SNew(SBox).MaxDesiredWidth(1100.f)
						[
							SAssignNew(BuildRow, SWrapBox).UseAllottedSize(true).InnerSlotPadding(FVector2D(8, 8))
						]
					]
					+ SVerticalBox::Slot().AutoHeight().Padding(0, 0, 0, 8)
					[
						SNew(SBox).MaxDesiredWidth(1100.f)
						[
							SAssignNew(WarRow, SWrapBox).UseAllottedSize(true).InnerSlotPadding(FVector2D(8, 8))
						]
					]
					+ SVerticalBox::Slot().AutoHeight().Padding(0, 12, 0, 0)
					[
						SNew(SHorizontalBox)
						+ SHorizontalBox::Slot().AutoWidth()
						[
							SAssignNew(UpgradeButton, SButton)
							.ContentPadding(FMargin(18, 8))
							.OnClicked_Lambda([Weak = TWeakObjectPtr<AKPCastleActor>(this)]()
							{
								if (Weak.IsValid() && !Weak->SelectedId.IsEmpty()) { Weak->SendOrder(TEXT("upgrade"), Weak->SelectedId); }
								return FReply::Handled();
							})
							[
								SNew(STextBlock).Text(FText::FromString(TEXT("Улучшить")))
								.Font(FCoreStyle::GetDefaultFontStyle("Bold", 15))
							]
						]
						+ SHorizontalBox::Slot().AutoWidth().Padding(12, 0, 0, 0)
						[
							SAssignNew(DemolishButton, SButton)
							.ContentPadding(FMargin(18, 8))
							.OnClicked_Lambda([Weak = TWeakObjectPtr<AKPCastleActor>(this)]()
							{
								if (Weak.IsValid() && !Weak->SelectedId.IsEmpty()) { Weak->SendOrder(TEXT("demolish"), Weak->SelectedId); }
								return FReply::Handled();
							})
							[
								SNew(STextBlock).Text(FText::FromString(TEXT("Снести")))
								.Font(FCoreStyle::GetDefaultFontStyle("Bold", 15))
							]
						]
						+ SHorizontalBox::Slot().AutoWidth().Padding(12, 0, 0, 0)
						[
							SNew(SButton)
							.ContentPadding(FMargin(18, 8))
							.OnClicked_Lambda([Weak = TWeakObjectPtr<AKPCastleActor>(this)]()
							{
								if (Weak.IsValid()) { Weak->SendOrder(TEXT("collect"), FString()); }
								return FReply::Handled();
							})
							[
								SNew(STextBlock).Text(FText::FromString(TEXT("Собрать всё")))
								.Font(FCoreStyle::GetDefaultFontStyle("Bold", 15))
							]
						]
						+ SHorizontalBox::Slot().AutoWidth().Padding(12, 0, 0, 0)
						[
							SNew(SButton)
							.ContentPadding(FMargin(18, 8))
							.OnClicked_Lambda([Weak = TWeakObjectPtr<AKPCastleActor>(this)]()
							{
								if (Weak.IsValid() && !Weak->LastBattleId.IsEmpty())
								{
									if (Weak->bMapMode) { Weak->ToggleMap(); } // бой показывается на земле замка
									Weak->FetchReplay(Weak->LastBattleId);
								}
								return FReply::Handled();
							})
							[
								SNew(STextBlock).Text(FText::FromString(TEXT("Показать последний бой")))
								.Font(FCoreStyle::GetDefaultFontStyle("Bold", 15))
							]
						]
						+ SHorizontalBox::Slot().AutoWidth().Padding(12, 0, 0, 0)
						[
							SNew(SButton)
							.ContentPadding(FMargin(18, 8))
							.OnClicked_Lambda([Weak = TWeakObjectPtr<AKPCastleActor>(this)]()
							{
								if (Weak.IsValid()) { Weak->SendOrder(TEXT("call_raid"), FString()); }
								return FReply::Handled();
							})
							[
								SNew(STextBlock).Text(FText::FromString(TEXT("Позвать набег (проверка)")))
								.Font(FCoreStyle::GetDefaultFontStyle("Bold", 15))
							]
						]
						+ SHorizontalBox::Slot().AutoWidth().Padding(12, 0, 0, 0)
						[
							SNew(SButton)
							.ContentPadding(FMargin(18, 8))
							.OnClicked_Lambda([Weak = TWeakObjectPtr<AKPCastleActor>(this)]()
							{
								if (Weak.IsValid()) { Weak->SendTrial(); }
								return FReply::Handled();
							})
							[
								SNew(STextBlock).Text(FText::FromString(TEXT("Пробный штурм")))
								.Font(FCoreStyle::GetDefaultFontStyle("Bold", 15))
							]
						]
						+ SHorizontalBox::Slot().AutoWidth().Padding(12, 0, 0, 0)
						[
							SNew(SButton)
							.ContentPadding(FMargin(18, 8))
							.OnClicked_Lambda([Weak = TWeakObjectPtr<AKPCastleActor>(this)]()
							{
								if (Weak.IsValid()) { Weak->SendOrder(TEXT("typical"), FString()); }
								return FReply::Handled();
							})
							[
								SNew(STextBlock).Text(FText::FromString(TEXT("Типовая застройка")))
								.Font(FCoreStyle::GetDefaultFontStyle("Bold", 15))
							]
						]
						+ SHorizontalBox::Slot().AutoWidth().Padding(12, 0, 0, 0)
						[
							SNew(SButton)
							.ContentPadding(FMargin(18, 8))
							.OnClicked_Lambda([Weak = TWeakObjectPtr<AKPCastleActor>(this)]()
							{
								if (Weak.IsValid()) { Weak->ToggleMap(); }
								return FReply::Handled();
							})
							[
								SAssignNew(MapButtonText, STextBlock).Text(FText::FromString(TEXT("Карта государства")))
								.Font(FCoreStyle::GetDefaultFontStyle("Bold", 15))
							]
						]
					]
				]
			];
		GEngine->GameViewport->AddViewportWidgetContent(StatusRoot.ToSharedRef());
	}

	// Для проверки без человека: запуск с -KPShotEvery=5 раз в 5 секунд кладёт снимок экрана в Saved/kp_live.png.
	float ShotEvery = 0.f;
	if (FParse::Value(FCommandLine::Get(), TEXT("KPShotEvery="), ShotEvery) && ShotEvery > 0.f)
	{
		FTimerHandle Shot;
		GetWorldTimerManager().SetTimer(Shot, FTimerDelegate::CreateLambda([]()
		{
			FScreenshotRequest::RequestScreenshot(FPaths::Combine(FPaths::ProjectSavedDir(), TEXT("kp_live.png")), true, false);
			extern ENGINE_API float GAverageFPS;
			UE_LOG(LogKP, Display, TEXT("KP_FPS %.1f"), GAverageFPS);
		}), ShotEvery, true);
	}

	// Для проверки без человека: -KPTestBuild=4,3,farm через 6 с «щёлкает» по свободной клетке, ещё через 3 с закладывает постройку.
	FString TestBuild;
	if (FParse::Value(FCommandLine::Get(), TEXT("KPTestBuild="), TestBuild, false))
	{
		TArray<FString> P;
		TestBuild.ParseIntoArray(P, TEXT(","));
		if (P.Num() == 3)
		{
			const FVector Target = GetActorTransform().TransformPosition(CellCenter(FCString::Atoi(*P[0]), FCString::Atoi(*P[1])) + FVector(0, 0, 10));
			const FString Type = P[2];
			TWeakObjectPtr<AKPCastleActor> WeakB(this);
			FTimerHandle B1, B2;
			GetWorldTimerManager().SetTimer(B1, FTimerDelegate::CreateLambda([WeakB, Target]()
			{
				APlayerController* PC = WeakB.IsValid() ? WeakB->GetWorld()->GetFirstPlayerController() : nullptr;
				FVector2D Screen;
				if (PC && PC->ProjectWorldLocationToScreen(Target, Screen)) { WeakB->SelectAtScreen(Screen); }
			}), 6.f, false);
			GetWorldTimerManager().SetTimer(B2, FTimerDelegate::CreateLambda([WeakB, Type]()
			{
				if (WeakB.IsValid()) { WeakB->SendBuild(Type); }
			}), 9.f, false);
		}
	}

	// Для проверки без человека: -KPTestSelect=1,1 через 6 с «щёлкает» по клетке, ещё через 3 с жмёт «Улучшить».
	FString TestCell;
	if (FParse::Value(FCommandLine::Get(), TEXT("KPTestSelect="), TestCell))
	{
		FString SX, SY;
		TestCell.Split(TEXT(","), &SX, &SY);
		const FVector Target = GetActorTransform().TransformPosition(CellCenter(FCString::Atoi(*SX), FCString::Atoi(*SY)) + FVector(0, 0, 60));
		TWeakObjectPtr<AKPCastleActor> Weak(this);
		FTimerHandle T1, T2;
		GetWorldTimerManager().SetTimer(T1, FTimerDelegate::CreateLambda([Weak, Target]()
		{
			APlayerController* PC = Weak.IsValid() ? Weak->GetWorld()->GetFirstPlayerController() : nullptr;
			FVector2D Screen;
			if (PC && PC->ProjectWorldLocationToScreen(Target, Screen)) { Weak->SelectAtScreen(Screen); }
		}), 6.f, false);
		GetWorldTimerManager().SetTimer(T2, FTimerDelegate::CreateLambda([Weak]()
		{
			if (Weak.IsValid() && !Weak->SelectedId.IsEmpty()) { Weak->SendOrder(TEXT("upgrade"), Weak->SelectedId); }
		}), 9.f, false);
	}
	RefreshPanel();
	Focus = Buildings.Num() > 0 ? BuildingCenter(Buildings[0]) : FVector::ZeroVector;
	FParse::Value(FCommandLine::Get(), TEXT("KPZoom="), Zoom);
	if (FParse::Param(FCommandLine::Get(), TEXT("KPTestTypical")))
	{
		FTimerHandle T;
		GetWorldTimerManager().SetTimer(T, FTimerDelegate::CreateLambda([Weak = TWeakObjectPtr<AKPCastleActor>(this)]()
		{
			if (Weak.IsValid()) { Weak->SendOrder(TEXT("typical"), FString()); }
		}), 7.f, true);
	}
	if (FParse::Param(FCommandLine::Get(), TEXT("KPTestMap")))
	{
		FTimerHandle T, T2;
		TWeakObjectPtr<AKPCastleActor> W(this);
		GetWorldTimerManager().SetTimer(T, FTimerDelegate::CreateLambda([W]() { if (W.IsValid()) { W->ToggleMap(); } }), 7.f, false);
		GetWorldTimerManager().SetTimer(T2, FTimerDelegate::CreateLambda([W]()
		{
			if (!W.IsValid()) { return; }
			for (const FKPSite& Site : W->Sites)
			{
				if (Site.Kind == TEXT("camp"))
				{
					APlayerController* PC = W->GetWorld()->GetFirstPlayerController();
					W->Focus = W->SitePos(Site.X, Site.Y);
					W->Zoom = 3200.f;
					W->UpdateCamera();
					W->SelectedSite = Site.Id;
					W->RebuildRealm();
					W->RefreshPanel();
					break;
				}
			}
		}), 16.f, false);
	}
	if (FParse::Param(FCommandLine::Get(), TEXT("KPTestMarch")))
	{
		// раз в 6 с: если дома есть воины, шлём их на самый слабый лагерь; иначе разведка
		FTimerHandle T;
		TWeakObjectPtr<AKPCastleActor> W(this);
		GetWorldTimerManager().SetTimer(T, FTimerDelegate::CreateLambda([W]()
		{
			if (!W.IsValid() || !W->bMapMode || W->Squads.Num() > 0) { return; }
			const bool bFar = FParse::Param(FCommandLine::Get(), TEXT("KPFar"));
			const FKPSite* Best = nullptr;
			for (const FKPSite& Site : W->Sites) { if (Site.Kind == TEXT("camp") && (!Best || (bFar ? Site.Travel > Best->Travel : Site.Power < Best->Power))) { Best = &Site; } }
			if (!Best) { return; }
			double Men = 0;
			if (W->HomeArmy.IsValid()) { W->HomeArmy->TryGetNumberField(TEXT("spearman"), Men); }
			W->SelectedSite = Best->Id;
			W->Focus = bFar ? W->Focus : (W->SitePos(Best->X, Best->Y) + W->Focus) / 2;
			if (bFar) { W->Zoom = 2600.f; }
			W->UpdateCamera();
			W->RebuildRealm();
			W->RefreshPanel();
			UE_LOG(LogKP, Display, TEXT("KP_ORDER %s %s"), Men > 0 ? TEXT("march") : TEXT("scout"), *Best->Id);
			W->SendOrder(Men > 0 ? TEXT("march") : TEXT("scout"), FString());
		}), 6.f, true, 12.f);
	}
	if (FParse::Param(FCommandLine::Get(), TEXT("KPTestTrial")))
	{
		FTimerHandle T;
		GetWorldTimerManager().SetTimer(T, FTimerDelegate::CreateLambda([Weak = TWeakObjectPtr<AKPCastleActor>(this)]()
		{
			if (Weak.IsValid()) { Weak->SendTrial(); }
		}), 8.f, false);
	}
	UpdateCamera();

	ServerUrl = TEXT("http://127.0.0.1:8080");
	GConfig->GetString(TEXT("KamennyPredel"), TEXT("ServerUrl"), ServerUrl, GGameIni);
	ServerUrl.RemoveFromEnd(TEXT("/"));

	SetStatus(TEXT("Соединяюсь с сервером…"));
	LoadAccount();
	SignIn(AccountName.IsEmpty());
}

void AKPCastleActor::EndPlay(const EEndPlayReason::Type Reason)
{
	GetWorldTimerManager().ClearTimer(PollTimer);
	if (StatusRoot.IsValid() && GEngine && GEngine->GameViewport)
	{
		GEngine->GameViewport->RemoveViewportWidgetContent(StatusRoot.ToSharedRef());
	}
	StatusRoot.Reset();
	StatusText.Reset();
	PanelText.Reset();
	NoticeText.Reset();
	BuildRow.Reset();
	WarRow.Reset();
	MapButtonText.Reset();
	GetWorldTimerManager().ClearTimer(BattleTimer);
	DemolishButton.Reset();
	UpgradeButton.Reset();
	Super::EndPlay(Reason);
}

void AKPCastleActor::PanForward(float V)
{
	APlayerController* PC = GetWorld()->GetFirstPlayerController();
	if (PC && PC->IsInputKeyDown(EKeys::S)) { V -= 1.f; }
	if (PC && PC->IsInputKeyDown(EKeys::Down)) { V -= 1.f; }
	if (V != 0.f)
	{
		const float Step = FMath::Clamp(V, -1.f, 1.f) * Zoom * 0.9f * GetWorld()->GetDeltaSeconds() * 0.5f;
		Focus += FVector(-0.883f, 0.469f, 0.f) * Step; // «вперёд» по земле при повороте камеры 152°
		UpdateCamera();
	}
}

void AKPCastleActor::PanRight(float V)
{
	APlayerController* PC = GetWorld()->GetFirstPlayerController();
	if (PC && PC->IsInputKeyDown(EKeys::A)) { V -= 1.f; }
	if (PC && PC->IsInputKeyDown(EKeys::Left)) { V -= 1.f; }
	if (V != 0.f)
	{
		const float Step = FMath::Clamp(V, -1.f, 1.f) * Zoom * 0.9f * GetWorld()->GetDeltaSeconds() * 0.5f;
		Focus += FVector(-0.469f, -0.883f, 0.f) * Step;
		UpdateCamera();
	}
}

void AKPCastleActor::ZoomAxis(float V)
{
	if (V != 0.f)
	{
		Zoom = FMath::Clamp(Zoom * (1.f - 0.12f * V), 900.f, 9000.f);
		UpdateCamera();
	}
}

void AKPCastleActor::UpdateCamera()
{
	if (!ViewCam) { return; }
	const float Limit = bMapMode ? 44 * MapCell + 3500.f : (LandTo - LandFrom) * CellSize / 2 + 1500.f;
	const FVector Mid = bMapMode ? MapOrigin : FVector::ZeroVector;
	Focus.X = FMath::Clamp(Focus.X, Mid.X - Limit, Mid.X + Limit);
	Focus.Y = FMath::Clamp(Focus.Y, Mid.Y - Limit, Mid.Y + Limit);
	const FRotator Rot(-40.f, 152.f, 0.f);
	ViewCam->SetActorLocationAndRotation(GetActorTransform().TransformPosition(Focus) - Rot.Vector() * Zoom, Rot);
}

void AKPCastleActor::SetStatus(const FString& Text)
{
	if (StatusText.IsValid())
	{
		StatusText->SetText(FText::FromString(Text));
	}
}

// ---------------------------------------------------------------- связь

void AKPCastleActor::LoadAccount()
{
	// Учётная запись клиента лежит в Saved/kp_account.json и в репозиторий не попадает.
	FString Raw;
	TSharedPtr<FJsonObject> Obj;
	if (FFileHelper::LoadFileToString(Raw, *AccountFile())
		&& FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Raw), Obj) && Obj.IsValid())
	{
		Obj->TryGetStringField(TEXT("name"), AccountName);
		Obj->TryGetStringField(TEXT("password"), AccountPassword);
	}
}

void AKPCastleActor::SaveAccount() const
{
	TSharedRef<FJsonObject> Obj = MakeShared<FJsonObject>();
	Obj->SetStringField(TEXT("name"), AccountName);
	Obj->SetStringField(TEXT("password"), AccountPassword);
	FString Raw;
	FJsonSerializer::Serialize(Obj, TJsonWriterFactory<>::Create(&Raw));
	FFileHelper::SaveStringToFile(Raw, *AccountFile(), FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
}

void AKPCastleActor::SignIn(bool bRegister)
{
	if (bRegister)
	{
		// Первый запуск: заводим свой замок на сервере.
		AccountName = TEXT("pc_") + FGuid::NewGuid().ToString(EGuidFormats::Digits).Left(6).ToLower();
		AccountPassword = FGuid::NewGuid().ToString(EGuidFormats::Digits).ToLower();
	}
	TSharedRef<FJsonObject> Body = MakeShared<FJsonObject>();
	Body->SetStringField(TEXT("name"), AccountName);
	Body->SetStringField(TEXT("password"), AccountPassword);
	FString Raw;
	FJsonSerializer::Serialize(Body, TJsonWriterFactory<>::Create(&Raw));

	TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Req = FHttpModule::Get().CreateRequest();
	Req->SetURL(ServerUrl + (bRegister ? TEXT("/api/register") : TEXT("/api/login")));
	Req->SetVerb(TEXT("POST"));
	Req->SetHeader(TEXT("Content-Type"), TEXT("application/json"));
	Req->SetContentAsString(Raw);
	Req->SetTimeout(5.f);
	TWeakObjectPtr<AKPCastleActor> Weak(this);
	Req->OnProcessRequestComplete().BindLambda([Weak, bRegister](FHttpRequestPtr R, FHttpResponsePtr S, bool bOk)
	{
		if (Weak.IsValid()) { Weak->OnSignIn(R, S, bOk, bRegister); }
	});
	Req->ProcessRequest();
}

void AKPCastleActor::OnSignIn(FHttpRequestPtr Req, FHttpResponsePtr Res, bool bOk, bool bWasRegister)
{
	TSharedPtr<FJsonObject> Obj;
	const bool bParsed = bOk && Res.IsValid()
		&& FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Res->GetContentAsString()), Obj) && Obj.IsValid();

	if (bParsed && Res->GetResponseCode() == 200 && Obj->TryGetStringField(TEXT("token"), Token))
	{
		if (bWasRegister) { SaveAccount(); }
		UE_LOG(LogKP, Display, TEXT("KP_SIGNED_IN %s"), *AccountName);
		Poll();
		GetWorldTimerManager().SetTimer(PollTimer, this, &AKPCastleActor::Poll, PollSeconds, true);
		return;
	}

	TWeakObjectPtr<AKPCastleActor> Weak(this);
	if (bParsed && Res->GetResponseCode() == 401 && !bWasRegister)
	{
		// Сервер нас не знает (например, его мир начали заново) — заводим замок снова.
		SignIn(true);
		return;
	}
	SetStatus(FString::Printf(TEXT("Нет связи с сервером %s\nЗапустите сервер замка, клиент подключится сам."), *ServerUrl));
	FTimerHandle Retry;
	const bool bAgainRegister = bWasRegister;
	GetWorldTimerManager().SetTimer(Retry, FTimerDelegate::CreateLambda([Weak, bAgainRegister]()
	{
		if (Weak.IsValid()) { Weak->SignIn(bAgainRegister); }
	}), RetrySeconds, false);
}

void AKPCastleActor::Poll()
{
	if (!Token.IsEmpty()) { PollRealm(); }
	if (bRequestInFlight || Token.IsEmpty())
	{
		return;
	}
	bRequestInFlight = true;
	TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Req = FHttpModule::Get().CreateRequest();
	Req->SetURL(ServerUrl + TEXT("/api/castle"));
	Req->SetVerb(TEXT("GET"));
	Req->SetHeader(TEXT("Authorization"), TEXT("Bearer ") + Token);
	Req->SetTimeout(5.f);
	TWeakObjectPtr<AKPCastleActor> Weak(this);
	Req->OnProcessRequestComplete().BindLambda([Weak](FHttpRequestPtr R, FHttpResponsePtr S, bool bOk)
	{
		if (Weak.IsValid()) { Weak->OnCastle(R, S, bOk); }
	});
	Req->ProcessRequest();
}

void AKPCastleActor::OnCastle(FHttpRequestPtr Req, FHttpResponsePtr Res, bool bOk)
{
	bRequestInFlight = false;
	if (!bOk || !Res.IsValid())
	{
		SetStatus(FString::Printf(TEXT("Связь с сервером %s потеряна, пробую снова…"), *ServerUrl));
		return;
	}
	if (Res->GetResponseCode() == 401)
	{
		// Сеанс кончился — входим заново.
		Token.Reset();
		GetWorldTimerManager().ClearTimer(PollTimer);
		SignIn(false);
		return;
	}
	TSharedPtr<FJsonObject> Obj;
	if (Res->GetResponseCode() == 200
		&& FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Res->GetContentAsString()), Obj) && Obj.IsValid())
	{
		ApplyCastle(Obj);
	}
}

void AKPCastleActor::ApplyCastle(const TSharedPtr<FJsonObject>& Castle)
{
	// Кого сейчас улучшают.
	TSet<FString> Upgrading;
	FString QueueLine;
	const TArray<TSharedPtr<FJsonValue>>* Queue = nullptr;
	if (Castle->TryGetArrayField(TEXT("queue"), Queue))
	{
		for (const TSharedPtr<FJsonValue>& V : *Queue)
		{
			const TSharedPtr<FJsonObject>* Q = nullptr;
			if (!V->TryGetObject(Q)) { continue; }
			FString Id, Name;
			double ToLevel = 0, Left = 0;
			(*Q)->TryGetStringField(TEXT("buildingId"), Id);
			(*Q)->TryGetStringField(TEXT("name"), Name);
			(*Q)->TryGetNumberField(TEXT("toLevel"), ToLevel);
			(*Q)->TryGetNumberField(TEXT("secondsLeft"), Left);
			if (Upgrading.Num() == 0)
			{
				Upgrading.Add(Id); // строят только первую в очереди, остальные ждут
				QueueLine = FString::Printf(TEXT("Стройка: %s, уровень %d, осталось %d с"), *Name, (int32)ToLevel, (int32)Left);
			}
		}
		if (Queue->Num() > 1)
		{
			QueueLine += FString::Printf(TEXT(" (в очереди ещё %d)"), Queue->Num() - 1);
		}
	}

	const TSharedPtr<FJsonObject>* NamesObj = nullptr;
	if (Castle->TryGetObjectField(TEXT("resourceNames"), NamesObj)) { ResourceNames = *NamesObj; }

	TArray<FKPBuilding> Next;
	FString Signature;
	const TArray<TSharedPtr<FJsonValue>>* List = nullptr;
	if (Castle->TryGetArrayField(TEXT("buildings"), List))
	{
		for (const TSharedPtr<FJsonValue>& V : *List)
		{
			const TSharedPtr<FJsonObject>* O = nullptr;
			if (!V->TryGetObject(O)) { continue; }
			FKPBuilding B;
			double Level = 1, X = -1, Y = -1;
			(*O)->TryGetStringField(TEXT("id"), B.Id);
			(*O)->TryGetStringField(TEXT("type"), B.Type);
			(*O)->TryGetNumberField(TEXT("level"), Level);
			(*O)->TryGetNumberField(TEXT("x"), X); // у стены и ворот места на клетке нет
			(*O)->TryGetNumberField(TEXT("y"), Y);
			B.Level = (int32)Level; B.X = (int32)X; B.Y = (int32)Y;
			B.bUpgrading = Upgrading.Contains(B.Id);
			double MaxLevel = 1;
			(*O)->TryGetStringField(TEXT("name"), B.Name);
			(*O)->TryGetNumberField(TEXT("maxLevel"), MaxLevel);
			B.MaxLevel = (int32)MaxLevel;
			double Size = 1;
			(*O)->TryGetNumberField(TEXT("size"), Size);
			B.Size = FMath::Max(1, (int32)Size);
			(*O)->TryGetBoolField(TEXT("building"), B.bBuilding);
			const TSharedPtr<FJsonObject>* TowerOrder = nullptr;
			if ((*O)->TryGetObjectField(TEXT("order"), TowerOrder))
			{
				double Hold = 0;
				(*TowerOrder)->TryGetStringField(TEXT("target"), B.OrderTarget);
				(*TowerOrder)->TryGetStringField(TEXT("top"), B.OrderTop);
				(*TowerOrder)->TryGetNumberField(TEXT("hold"), Hold);
				B.OrderHold = (int32)Hold;
			}
			const TSharedPtr<FJsonObject>* Workers = nullptr;
			if ((*O)->TryGetObjectField(TEXT("workers"), Workers))
			{
				double Busy = 0, Places = 0;
				(*Workers)->TryGetNumberField(TEXT("busy"), Busy);
				(*Workers)->TryGetNumberField(TEXT("places"), Places);
				B.InfoLine = FString::Printf(TEXT("Работников: %d из %d"), (int32)Busy, (int32)Places);
			}
			const TSharedPtr<FJsonObject>* Up = nullptr;
			if ((*O)->TryGetObjectField(TEXT("nextUpgrade"), Up))
			{
				double To = 0, Minutes = 0;
				(*Up)->TryGetNumberField(TEXT("toLevel"), To);
				(*Up)->TryGetNumberField(TEXT("minutes"), Minutes);
				const TSharedPtr<FJsonObject>* Cost = nullptr;
				(*Up)->TryGetObjectField(TEXT("cost"), Cost);
				B.UpgradeLine = FString::Printf(TEXT("До уровня %d: %s, %s"), (int32)To, Cost ? *CostLine(*Cost) : TEXT(""), *TimeText(Minutes));
				FString Blocked;
				if ((*Up)->TryGetStringField(TEXT("blockedBy"), Blocked) && !Blocked.IsEmpty()) { B.UpgradeLine += TEXT("\nПока нельзя: ") + Blocked; }
			}
			const TSharedPtr<FJsonObject>* Ready = nullptr;
			if ((*O)->TryGetObjectField(TEXT("ready"), Ready))
			{
				FString Res; double Amount = 0;
				(*Ready)->TryGetStringField(TEXT("res"), Res);
				(*Ready)->TryGetNumberField(TEXT("amount"), Amount);
				FString Label = Res;
				if (ResourceNames.IsValid()) { ResourceNames->TryGetStringField(Res, Label); }
				double Cap = 0, PerHour = 0;
				(*Ready)->TryGetNumberField(TEXT("cap"), Cap);
				(*Ready)->TryGetNumberField(TEXT("perHour"), PerHour);
				B.ReadyLine = FString::Printf(TEXT("Готово к сбору: %s %d из %d, %+d в час"), *Label, (int32)Amount, (int32)Cap, FMath::RoundToInt32(PerHour));
			}
			Signature += FString::Printf(TEXT("%s:%s:%d:%d:%d:%d:%d:%d;"), *B.Id, *B.Type, B.Level, B.X, B.Y, B.Size, B.bUpgrading ? 1 : 0, B.bBuilding ? 1 : 0);
			Next.Add(B);
		}
	}

	// Своя земля и что можно заложить: всё это решает и присылает сервер.
	const TSharedPtr<FJsonObject>* Field = nullptr;
	if (Castle->TryGetObjectField(TEXT("field"), Field))
	{
		const TSharedPtr<FJsonObject>* Land = nullptr;
		double From = LandFrom, To = LandTo;
		if ((*Field)->TryGetObjectField(TEXT("land"), Land))
		{
			(*Land)->TryGetNumberField(TEXT("from"), From);
			(*Land)->TryGetNumberField(TEXT("to"), To);
			LandFrom = (int32)From; LandTo = (int32)To;
		}
	}
	TArray<FString> Rows;
	if (Castle->TryGetStringArrayField(TEXT("terrain"), Rows))
	{
		const FString Sig = FString::Join(Rows, TEXT("|"));
		if (Sig != TerrainShown)
		{
			TerrainShown = Sig;
			Terrain = Rows;
			BuildTerrain();
		}
	}
	Buildable.Reset();
	const TArray<TSharedPtr<FJsonValue>>* Offer = nullptr;
	if (Castle->TryGetArrayField(TEXT("buildable"), Offer))
	{
		for (const TSharedPtr<FJsonValue>& V : *Offer)
		{
			const TSharedPtr<FJsonObject>* O = nullptr;
			FKPOffer Item;
			if (V->TryGetObject(O) && (*O)->TryGetStringField(TEXT("type"), Item.Type))
			{
				FString Name = Item.Type, Blocked;
				(*O)->TryGetStringField(TEXT("name"), Name);
				double Size = 1;
				(*O)->TryGetNumberField(TEXT("size"), Size);
				Item.Size = (int32)Size;
				const TSharedPtr<FJsonObject>* Cost = nullptr;
				Item.Label = Name;
				if ((*O)->TryGetStringField(TEXT("blockedBy"), Blocked) && !Blocked.IsEmpty())
				{
					Item.bBlocked = true;
					Item.Label += TEXT("\n") + Blocked;
				}
				else if ((*O)->TryGetObjectField(TEXT("cost"), Cost))
				{
					Item.Label += TEXT("\n") + CostLine(*Cost);
				}
				Buildable.Add(Item);
			}
		}
	}

	const bool bChanged = Signature != ShownSignature;
	Buildings = MoveTemp(Next); // цены и «готово к сбору» меняются чаще, чем вид
	if (bChanged)
	{
		ShownSignature = Signature;
		Rebuild();
		UE_LOG(LogKP, Display, TEXT("KP_CASTLE_SHOWN %s"), *Signature);
	}
	RefreshPanel();

	// Надпись: имя замка, склад с доходом в час, жители, войско, набег, стройка. Все числа готовыми присылает сервер.
	FString Name;
	Castle->TryGetStringField(TEXT("name"), Name);
	FString Text = Name;
	const TSharedPtr<FJsonObject>* Keep = nullptr;
	if (Castle->TryGetObjectField(TEXT("keep"), Keep))
	{
		double L = 0, M = 0;
		(*Keep)->TryGetNumberField(TEXT("level"), L); (*Keep)->TryGetNumberField(TEXT("maxLevel"), M);
		Text += FString::Printf(TEXT(", уровень %d из %d"), (int32)L, (int32)M);
	}
	const TSharedPtr<FJsonObject>* Storage = nullptr;
	const TSharedPtr<FJsonObject>* Names = nullptr;
	const TSharedPtr<FJsonObject>* PerHour = nullptr;
	if (Castle->TryGetObjectField(TEXT("storage"), Storage))
	{
		Castle->TryGetObjectField(TEXT("resourceNames"), Names);
		Castle->TryGetObjectField(TEXT("perHour"), PerHour);
		FString Line;
		const TCHAR* Keys[] = { TEXT("gold"), TEXT("wood"), TEXT("stone"), TEXT("grain"), TEXT("flour"), TEXT("bread"), TEXT("silver"), TEXT("ore"), TEXT("iron"), TEXT("tools"), TEXT("weapons") };
		for (const TCHAR* Key : Keys)
		{
			double Amount = 0;
			if (!(*Storage)->TryGetNumberField(Key, Amount)) { continue; }
			const bool bLate = FCString::Strcmp(Key, TEXT("ore")) == 0 || FCString::Strcmp(Key, TEXT("iron")) == 0 || FCString::Strcmp(Key, TEXT("tools")) == 0 || FCString::Strcmp(Key, TEXT("weapons")) == 0;
			if (bLate && Amount < 1) { continue; }
			FString Label = Key;
			if (Names) { (*Names)->TryGetStringField(Key, Label); }
			Line += FString::Printf(TEXT("%s%s %d"), Line.IsEmpty() ? TEXT("") : TEXT("   "), *Label, (int32)Amount);
			double Rate = 0;
			if (PerHour && (*PerHour)->TryGetNumberField(Key, Rate) && FMath::RoundToInt32(Rate) != 0)
			{
				Line += FString::Printf(TEXT(" (%+d)"), FMath::RoundToInt32(Rate));
			}
		}
		double Cap = 0;
		if (Castle->TryGetNumberField(TEXT("storageCap"), Cap)) { Line += FString::Printf(TEXT("   Склад до %d"), (int32)Cap); }
		Text += TEXT("\n") + Line;
	}
	const TSharedPtr<FJsonObject>* People = nullptr;
	if (Castle->TryGetObjectField(TEXT("people"), People))
	{
		double Res = 0, Idle = 0, Houses = 0, HousesMax = 0; bool bHungry = false;
		(*People)->TryGetNumberField(TEXT("residents"), Res); (*People)->TryGetNumberField(TEXT("idle"), Idle);
		(*People)->TryGetNumberField(TEXT("houses"), Houses); (*People)->TryGetNumberField(TEXT("housesMax"), HousesMax);
		(*People)->TryGetBoolField(TEXT("hungry"), bHungry);
		Text += FString::Printf(TEXT("\nЖителей %d, без дела %d, домов %d из %d%s"), (int32)Res, (int32)Idle, (int32)Houses, (int32)HousesMax, bHungry ? TEXT(", ГОЛОД") : TEXT(""));
	}
	const TSharedPtr<FJsonObject>* Army = nullptr;
	const TSharedPtr<FJsonObject>* Raid = nullptr;
	FString WarLine;
	if (Castle->TryGetObjectField(TEXT("army"), Army))
	{
		double Sol = 0, Power = 0, Training = 0, Wounded = 0;
		(*Army)->TryGetNumberField(TEXT("soldiers"), Sol); (*Army)->TryGetNumberField(TEXT("power"), Power);
		(*Army)->TryGetNumberField(TEXT("training"), Training); (*Army)->TryGetNumberField(TEXT("wounded"), Wounded);
		WarLine = FString::Printf(TEXT("Воинов %d, сила %d"), (int32)Sol, (int32)Power);
		const TSharedPtr<FJsonObject>* ByType = nullptr;
		if ((*Army)->TryGetObjectField(TEXT("byType"), ByType)) { HomeArmy = *ByType; }
		WoundedNow = (int32)Wounded;
		Units.Reset();
		const TArray<TSharedPtr<FJsonValue>>* UnitList = nullptr;
		if ((*Army)->TryGetArrayField(TEXT("units"), UnitList))
		{
			for (const TSharedPtr<FJsonValue>& V : *UnitList)
			{
				const TSharedPtr<FJsonObject>* O = nullptr;
				FKPOffer Item;
				if (!V->TryGetObject(O) || !(*O)->TryGetStringField(TEXT("type"), Item.Type)) { continue; }
				FString UName = Item.Type, Blocked;
				(*O)->TryGetStringField(TEXT("name"), UName);
				double UPower = 0;
				(*O)->TryGetNumberField(TEXT("power"), UPower);
				Item.Label = FString::Printf(TEXT("%s, сила %d"), *UName, (int32)UPower);
				const TSharedPtr<FJsonObject>* Cost = nullptr;
				if ((*O)->TryGetStringField(TEXT("blockedBy"), Blocked) && !Blocked.IsEmpty()) { Item.bBlocked = true; Item.Label += TEXT("\n") + Blocked; }
				else if ((*O)->TryGetObjectField(TEXT("cost"), Cost)) { Item.Label += TEXT("\n") + CostLine(*Cost); }
				Units.Add(Item);
			}
		}
		if (Training > 0) { WarLine += FString::Printf(TEXT(", учатся %d"), (int32)Training); }
		if (Wounded > 0) { WarLine += FString::Printf(TEXT(", раненых %d"), (int32)Wounded); }
	}
	if (Castle->TryGetObjectField(TEXT("raid"), Raid))
	{
		double Power = 0, Left = 0; bool bWarned = false;
		(*Raid)->TryGetNumberField(TEXT("power"), Power); (*Raid)->TryGetNumberField(TEXT("secondsLeft"), Left);
		(*Raid)->TryGetBoolField(TEXT("warned"), bWarned);
		const TSharedPtr<FJsonObject>* RA = nullptr;
		if ((*Raid)->TryGetObjectField(TEXT("army"), RA)) { RaidArmy = *RA; }
		WarLine += FString::Printf(TEXT("%s%s силой %d через %d с"), WarLine.IsEmpty() ? TEXT("") : TEXT("   "), bWarned ? TEXT("ИДЁТ НАБЕГ") : TEXT("Набег"), (int32)Power, (int32)Left);
	}
	const TSharedPtr<FJsonObject>* Defense = nullptr;
	if (Castle->TryGetObjectField(TEXT("defense"), Defense))
	{
		double Used = 0, Budget = 0;
		(*Defense)->TryGetNumberField(TEXT("used"), Used); (*Defense)->TryGetNumberField(TEXT("budget"), Budget);
		WarLine += FString::Printf(TEXT("   Оборона %s из %d"), *FString::SanitizeFloat(Used, 0), (int32)Budget);
	}
	const TSharedPtr<FJsonObject>* Doctrine = nullptr;
	const TSharedPtr<FJsonObject>* DNow = nullptr;
	if (Castle->TryGetObjectField(TEXT("doctrine"), Doctrine) && (*Doctrine)->TryGetObjectField(TEXT("now"), DNow))
	{
		FString DName, Side;
		(*DNow)->TryGetStringField(TEXT("name"), DName); (*DNow)->TryGetStringField(TEXT("side"), Side);
		RaidSide = Side;
		const FString SideRu = Side == TEXT("north") ? TEXT("с севера") : Side == TEXT("south") ? TEXT("с юга") : Side == TEXT("east") ? TEXT("с востока") : Side == TEXT("west") ? TEXT("с запада") : Side;
		if (!DName.IsEmpty()) { WarLine += FString::Printf(TEXT("\nВраг сейчас: %s, идёт %s"), *DName, *SideRu); }
	}
	if (!WarLine.IsEmpty()) { Text += TEXT("\n") + WarLine; }
	// Бои: исход считает сервер; клиент только показывает запись.
	const TArray<TSharedPtr<FJsonValue>>* Battles = nullptr;
	FString NewestId;
	if (Castle->TryGetArrayField(TEXT("battles"), Battles) && Battles->Num() > 0)
	{
		const TSharedPtr<FJsonObject>* O = nullptr;
		if ((*Battles)[0]->TryGetObject(O))
		{
			(*O)->TryGetStringField(TEXT("id"), NewestId);
			FString ResultName;
			(*O)->TryGetStringField(TEXT("resultName"), ResultName);
			double Att = 0, Def = 0, SA = 0, SD = 0;
			(*O)->TryGetNumberField(TEXT("attackers"), Att); (*O)->TryGetNumberField(TEXT("defenders"), Def);
			const TSharedPtr<FJsonObject>* Sur = nullptr;
			if ((*O)->TryGetObjectField(TEXT("survivors"), Sur))
			{
				(*Sur)->TryGetNumberField(TEXT("attackers"), SA); (*Sur)->TryGetNumberField(TEXT("defenders"), SD);
			}
			LastBattleLine = FString::Printf(TEXT("Последний бой: %s. Врагов было %d, осталось %d. Наших было %d, осталось %d"), *ResultName, (int32)Att, (int32)SA, (int32)Def, (int32)SD);
		}
	}
	if (!NewestId.IsEmpty() && NewestId != LastBattleId)
	{
		LastBattleId = NewestId;
		if (bBattlesSeen && !bMapMode) { FetchReplay(NewestId); } // новый бой случился при нас: показываем (на карте не отвлекаем)
	}
	bBattlesSeen = true;
	if (!LastBattleLine.IsEmpty()) { Text += TEXT("\n") + LastBattleLine; }
	if (!RealmLine.IsEmpty()) { Text += TEXT("\n") + RealmLine; }
	if (!QueueLine.IsEmpty())
	{
		Text += TEXT("\n") + QueueLine;
	}
	SetStatus(Text);
}

// ---------------------------------------------------------------- выбор и приказы

const FKPBuilding* AKPCastleActor::FindBuilding(const FString& Id) const
{
	return Buildings.FindByPredicate([&Id](const FKPBuilding& B) { return B.Id == Id; });
}

FString AKPCastleActor::CostLine(const TSharedPtr<FJsonObject>& Cost) const
{
	FString Line;
	const TCHAR* Keys[] = { TEXT("gold"), TEXT("wood"), TEXT("stone"), TEXT("grain"), TEXT("flour"), TEXT("bread"), TEXT("silver"), TEXT("ore"), TEXT("iron"), TEXT("tools"), TEXT("weapons") };
	for (const TCHAR* Key : Keys)
	{
		double Amount = 0;
		if (!Cost->TryGetNumberField(Key, Amount)) { continue; }
		FString Label = Key;
		if (ResourceNames.IsValid()) { ResourceNames->TryGetStringField(Key, Label); }
		Line += FString::Printf(TEXT("%s%s %d"), Line.IsEmpty() ? TEXT("") : TEXT(", "), *Label, (int32)Amount);
	}
	return Line;
}

void AKPCastleActor::OnClick()
{
	APlayerController* PC = GetWorld()->GetFirstPlayerController();
	float X = 0, Y = 0;
	if (PC && PC->GetMousePosition(X, Y))
	{
		SelectAtScreen(FVector2D(X, Y));
	}
}

void AKPCastleActor::SelectAtScreen(const FVector2D& Screen)
{
	APlayerController* PC = GetWorld()->GetFirstPlayerController();
	FHitResult Hit;
	FString Id;
	if (PC && PC->GetHitResultAtScreenPosition(Screen, ECC_Visibility, false, Hit))
	{
		if (const FString* Found = PartOwners.Find(Hit.GetComponent()))
		{
			Id = *Found;
		}
	}
	if (bMapMode)
	{
		SelectedSite = Id.StartsWith(TEXT("site:")) ? Id.Mid(5) : FString();
		Notice.Reset();
		UE_LOG(LogKP, Display, TEXT("KP_SITE %s"), *SelectedSite);
		RebuildRealm();
		RefreshPanel();
		return;
	}
	if (Id.IsEmpty() && Hit.bBlockingHit)
	{
		// щелчок по своей земле: какая это клетка и свободна ли она
		const FVector L = GetActorTransform().InverseTransformPosition(Hit.ImpactPoint);
		const int32 CY = FMath::FloorToInt32((L.X + GridHeight * CellSize / 2) / CellSize);
		const int32 CX = FMath::FloorToInt32((L.Y + GridWidth * CellSize / 2) / CellSize);
		const bool bInside = CX >= LandFrom && CY >= LandFrom && CX < LandTo && CY < LandTo;
		const bool bTaken = Buildings.ContainsByPredicate([CX, CY](const FKPBuilding& B)
		{
			return B.X >= 0 && CX >= B.X && CX < B.X + B.Size && CY >= B.Y && CY < B.Y + B.Size;
		});
		const TCHAR Ground = TerrainAt(CX, CY);
		if (bInside && !bTaken && Ground != TEXT('.'))
		{
			SelCellX = SelCellY = -1;
			SelectedId.Reset();
			Notice = Ground == TEXT('f') ? TEXT("Здесь лес, строить нельзя") : TEXT("Здесь скалы, строить нельзя");
			ShownSignature.Reset();
			Rebuild();
			RefreshPanel();
			return;
		}
		if (bInside && !bTaken)
		{
			SelectCell(CX, CY);
			return;
		}
	}
	Select(Id); // щелчок мимо построек снимает выбор
}

void AKPCastleActor::SelectCell(int32 X, int32 Y)
{
	SelectedId.Reset();
	SelCellX = X;
	SelCellY = Y;
	Notice.Reset();
	Rebuild();
	RefreshPanel();
	UE_LOG(LogKP, Display, TEXT("KP_CELL %d,%d"), X, Y);
}

void AKPCastleActor::SendBuild(const FString& BuildingType)
{
	if (SelCellX >= 0 && SelCellY >= 0)
	{
		SendOrder(TEXT("build"), FString(), BuildingType, SelCellX, SelCellY);
	}
}

void AKPCastleActor::Select(const FString& Id)
{
	if (Id == SelectedId && SelCellX < 0)
	{
		return;
	}
	SelectedId = Id;
	SelCellX = SelCellY = -1;
	Notice.Reset();
	Rebuild();
	RefreshPanel();
	UE_LOG(LogKP, Display, TEXT("KP_SELECTED %s"), *SelectedId);
}

void AKPCastleActor::RefreshPanel()
{
	if (!PanelText.IsValid())
	{
		return;
	}
	if (bMapMode)
	{
		FString MapText = TEXT("Карта государства. Щёлкните по замку, лагерю, месторождению или крепости");
		const FKPSite* Site = FindSite(SelectedSite);
		if (Site)
		{
			const FString Way = FString::Printf(TEXT("путь %d с"), Site->Travel);
			if (Site->Kind == TEXT("castle")) { MapText = FString::Printf(TEXT("%s%s, уровень %d, %s"), *Site->Name, Site->bMine ? TEXT(" (ваш)") : TEXT(""), Site->Level, *Way); }
			else if (Site->Kind == TEXT("camp")) { MapText = FString::Printf(TEXT("Лагерь разбойников, уровень %d. Сила охраны %d, добыча около %d, %s"), Site->Level, Site->Power, Site->Loot, *Way); }
			else if (Site->Kind == TEXT("fort")) { MapText = FString::Printf(TEXT("Крепость разбойников, уровень %d. Сила охраны %d, добыча около %d, %s"), Site->Level, Site->Power, Site->Loot, *Way); }
			else
			{
				FString ResName = Site->Res;
				if (ResourceNames.IsValid()) { ResourceNames->TryGetStringField(Site->Res, ResName); }
				MapText = FString::Printf(TEXT("Месторождение: %s, уровень %d, %s"), *ResName, Site->Level, *Way);
			}
		}
		PanelText->SetText(FText::FromString(MapText));
		NoticeText->SetText(FText::FromString(Notice));
		NoticeText->SetVisibility(Notice.IsEmpty() ? EVisibility::Collapsed : EVisibility::Visible);
		if (BuildRow.IsValid()) { BuildRow->ClearChildren(); BuildRow->SetVisibility(EVisibility::Collapsed); }
		if (DemolishButton.IsValid()) { DemolishButton->SetVisibility(EVisibility::Collapsed); }
		UpgradeButton->SetVisibility(EVisibility::Collapsed);
		if (WarRow.IsValid())
		{
			WarRow->ClearChildren();
			const bool bTarget = Site && !Site->bMine;
			if (bTarget)
			{
				const TCHAR* Types[] = { TEXT("march"), TEXT("scout") };
				const TCHAR* Labels[] = { TEXT("Отправить всё войско в поход"), TEXT("Разведать") };
				for (int32 i = 0; i < 2; ++i)
				{
					const FString Type = Types[i];
					WarRow->AddSlot()
					[
						SNew(SButton)
						.ContentPadding(FMargin(12, 6))
						.OnClicked_Lambda([Weak = TWeakObjectPtr<AKPCastleActor>(this), Type]()
						{
							if (Weak.IsValid()) { Weak->SendOrder(Type, FString()); }
							return FReply::Handled();
						})
						[
							SNew(STextBlock).Text(FText::FromString(Labels[i]))
							.Font(FCoreStyle::GetDefaultFontStyle("Bold", 12))
						]
					];
				}
			}
			WarRow->SetVisibility(bTarget ? EVisibility::Visible : EVisibility::Collapsed);
		}
		return;
	}
	const FKPBuilding* B = FindBuilding(SelectedId);
	FString Text;
	bool bCanUpgrade = false;
	const bool bCell = SelCellX >= 0 && SelCellY >= 0;
	if (bCell)
	{
		Text = Buildable.Num() > 0 ? TEXT("Свободное место. Что построить? Здание займёт 2 на 2 клетки от отмеченной, стена и ворота одну.") : TEXT("Свободное место");
	}
	else if (!B)
	{
		Text = TEXT("Щёлкните по постройке или по свободной земле. Камера: W A S D и колёсико мыши");
	}
	else if (B->bBuilding || B->Level == 0)
	{
		Text = FString::Printf(TEXT("%s: идёт стройка"), *B->Name);
	}
	else
	{
		Text = FString::Printf(TEXT("%s, уровень %d из %d"), *B->Name, B->Level, B->MaxLevel);
		if (!B->UpgradeLine.IsEmpty()) { Text += TEXT("\n") + B->UpgradeLine; bCanUpgrade = true; }
		else { Text += TEXT("\nВыше уровня нет"); }
		if (!B->InfoLine.IsEmpty()) { Text += TEXT("\n") + B->InfoLine; }
		if (!B->ReadyLine.IsEmpty()) { Text += TEXT("\n") + B->ReadyLine; }
	}
	PanelText->SetText(FText::FromString(Text));
	NoticeText->SetText(FText::FromString(Notice));
	NoticeText->SetVisibility(Notice.IsEmpty() ? EVisibility::Collapsed : EVisibility::Visible);
	if (BuildRow.IsValid())
	{
		BuildRow->ClearChildren();
		if (bCell)
		{
			for (const FKPOffer& P : Buildable)
			{
				const FString Type = P.Type;
				BuildRow->AddSlot()
				[
					SNew(SButton)
					.ContentPadding(FMargin(12, 6))
					.IsEnabled(!P.bBlocked)
					.OnClicked_Lambda([Weak = TWeakObjectPtr<AKPCastleActor>(this), Type]()
					{
						if (Weak.IsValid()) { Weak->SendBuild(Type); }
						return FReply::Handled();
					})
					[
						SNew(STextBlock).Text(FText::FromString(P.Label))
						.Font(FCoreStyle::GetDefaultFontStyle("Bold", 12))
					]
				];
			}
		}
		BuildRow->SetVisibility(bCell ? EVisibility::Visible : EVisibility::Collapsed);
	}
	if (WarRow.IsValid())
	{
		WarRow->ClearChildren();
		const bool bBarracks = B && B->Type == TEXT("barracks") && !B->bBuilding;
		const bool bHospital = B && B->Type == TEXT("hospital") && !B->bBuilding;
		if (bBarracks)
		{
			for (const FKPOffer& U : Units)
			{
				for (int32 Count : { 1, 5 })
				{
					const FString Type = U.Type;
					WarRow->AddSlot()
					[
						SNew(SButton)
						.ContentPadding(FMargin(12, 6))
						.IsEnabled(!U.bBlocked)
						.OnClicked_Lambda([Weak = TWeakObjectPtr<AKPCastleActor>(this), Type, Count]()
						{
							if (Weak.IsValid()) { Weak->SendTrain(Type, Count); }
							return FReply::Handled();
						})
						[
							SNew(STextBlock).Text(FText::FromString(Count == 1 ? TEXT("Обучить: ") + U.Label : FString(TEXT("Сразу 5"))))
							.Font(FCoreStyle::GetDefaultFontStyle("Bold", 12))
						]
					];
				}
			}
		}
		if (bHospital && WoundedNow > 0)
		{
			WarRow->AddSlot()
			[
				SNew(SButton)
				.ContentPadding(FMargin(12, 6))
				.OnClicked_Lambda([Weak = TWeakObjectPtr<AKPCastleActor>(this)]()
				{
					if (Weak.IsValid()) { Weak->SendOrder(TEXT("heal"), FString()); }
					return FReply::Handled();
				})
				[
					SNew(STextBlock).Text(FText::FromString(FString::Printf(TEXT("Вылечить раненых сразу (%d), за хлеб"), WoundedNow)))
					.Font(FCoreStyle::GetDefaultFontStyle("Bold", 12))
				]
			];
		}
		const bool bTower = B && B->Type == TEXT("tower") && !B->bBuilding;
		if (bTower)
		{
			const TCHAR* Keys[] = { TEXT("nearest"), TEXT("rams"), TEXT("strongest") };
			const TCHAR* Labels[] = { TEXT("Бить ближнего"), TEXT("Бить тараны"), TEXT("Бить сильнейшего") };
			for (int32 i = 0; i < 3; ++i)
			{
				const FString Key = Keys[i];
				const FString Id = B->Id;
				WarRow->AddSlot()
				[
					SNew(SButton)
					.ContentPadding(FMargin(12, 6))
					.IsEnabled(B->OrderTarget != Key)
					.OnClicked_Lambda([Weak = TWeakObjectPtr<AKPCastleActor>(this), Key, Id]()
					{
						if (Weak.IsValid()) { Weak->OrderUnit = Key; Weak->SendOrder(TEXT("tower_order"), Id); }
						return FReply::Handled();
					})
					[
						SNew(STextBlock).Text(FText::FromString(Labels[i]))
						.Font(FCoreStyle::GetDefaultFontStyle("Bold", 12))
					]
				];
			}
		}
		WarRow->SetVisibility(bBarracks || bHospital || bTower ? EVisibility::Visible : EVisibility::Collapsed);
	}
	if (DemolishButton.IsValid())
	{
		DemolishButton->SetVisibility(B && B->Type != TEXT("keep") ? EVisibility::Visible : EVisibility::Collapsed);
	}
	UpgradeButton->SetVisibility(B ? EVisibility::Visible : EVisibility::Collapsed);
	UpgradeButton->SetEnabled(bCanUpgrade);
}

void AKPCastleActor::SendOrder(const FString& Type, const FString& BuildingId, const FString& BuildingType, int32 X, int32 Y)
{
	if (Token.IsEmpty())
	{
		Notice = TEXT("Нет связи с сервером, приказ не отправлен");
		RefreshPanel();
		return;
	}
	// Клиент только просит: можно ли и что получится, решает сервер.
	TSharedRef<FJsonObject> Body = MakeShared<FJsonObject>();
	Body->SetStringField(TEXT("type"), Type);
	if (!BuildingId.IsEmpty()) { Body->SetStringField(TEXT("buildingId"), BuildingId); }
	if (!BuildingType.IsEmpty())
	{
		Body->SetStringField(TEXT("buildingType"), BuildingType);
		Body->SetNumberField(TEXT("x"), X);
		Body->SetNumberField(TEXT("y"), Y);
	}
	if (Type == TEXT("march") || Type == TEXT("scout"))
	{
		Body->SetStringField(TEXT("target"), SelectedSite);
		if (Type == TEXT("march") && HomeArmy.IsValid()) { Body->SetObjectField(TEXT("army"), HomeArmy); }
	}
	if (Type == TEXT("tower_order"))
	{
		if (const FKPBuilding* T = FindBuilding(BuildingId))
		{
			Body->SetStringField(TEXT("target"), OrderUnit);
			Body->SetStringField(TEXT("top"), T->OrderTop.IsEmpty() ? TEXT("far") : *T->OrderTop);
			Body->SetNumberField(TEXT("hold"), T->OrderHold);
		}
	}
	if (Type == TEXT("train"))
	{
		Body->SetStringField(TEXT("unit"), OrderUnit);
		Body->SetNumberField(TEXT("count"), OrderCount);
	}
	FString Raw;
	FJsonSerializer::Serialize(Body, TJsonWriterFactory<>::Create(&Raw));

	TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Req = FHttpModule::Get().CreateRequest();
	Req->SetURL(ServerUrl + TEXT("/api/order"));
	Req->SetVerb(TEXT("POST"));
	Req->SetHeader(TEXT("Content-Type"), TEXT("application/json"));
	Req->SetHeader(TEXT("Authorization"), TEXT("Bearer ") + Token);
	Req->SetContentAsString(Raw);
	Req->SetTimeout(5.f);
	TWeakObjectPtr<AKPCastleActor> Weak(this);
	Req->OnProcessRequestComplete().BindLambda([Weak](FHttpRequestPtr R, FHttpResponsePtr S, bool bOk)
	{
		if (Weak.IsValid()) { Weak->OnOrder(R, S, bOk); }
	});
	Req->ProcessRequest();
	UE_LOG(LogKP, Display, TEXT("KP_ORDER %s %s%s"), *Type, *BuildingId, *BuildingType);
}

// ---------------------------------------------------------------- карта государства
// Что стоит на карте и где, присылает сервер (GET /api/realm). Лес, трава и камни вокруг — только украшение клиента.

FVector AKPCastleActor::SitePos(int32 X, int32 Y) const
{
	return MapOrigin + FVector((Y - 43.5f) * MapCell, (X - 43.5f) * MapCell, 0.f);
}

const AKPCastleActor::FKPSite* AKPCastleActor::FindSite(const FString& Id) const
{
	return Id.IsEmpty() ? nullptr : Sites.FindByPredicate([&Id](const FKPSite& S) { return S.Id == Id; });
}

void AKPCastleActor::ToggleMap()
{
	bMapMode = !bMapMode;
	Swap(Focus, OtherFocus);
	Swap(Zoom, OtherZoom);
	if (bMapMode)
	{
		// при первом входе смотрим на свой замок на карте
		for (const FKPSite& S : Sites) { if (S.bMine && OtherFocus.Y < 40000.f && Focus.Equals(MapOrigin, 1.f)) { Focus = SitePos(S.X, S.Y); } }
	}
	float TestX = 0.f;
	if (bMapMode && FParse::Value(FCommandLine::Get(), TEXT("KPMapX="), TestX)) { Focus = MapOrigin + FVector(TestX, 1500.f, 0.f); Zoom = 8000.f; }
	SelectedSite.Reset();
	Notice.Reset();
	if (MapButtonText.IsValid()) { MapButtonText->SetText(FText::FromString(bMapMode ? TEXT("Вернуться в замок") : TEXT("Карта государства"))); }
	UE_LOG(LogKP, Display, TEXT("KP_MAP %d"), bMapMode ? 1 : 0);
	UpdateCamera();
	RefreshPanel();
}

void AKPCastleActor::PollRealm()
{
	if (bRealmInFlight) { return; }
	bRealmInFlight = true;
	TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Req = FHttpModule::Get().CreateRequest();
	Req->SetURL(ServerUrl + TEXT("/api/realm"));
	Req->SetVerb(TEXT("GET"));
	Req->SetHeader(TEXT("Authorization"), TEXT("Bearer ") + Token);
	Req->SetTimeout(5.f);
	TWeakObjectPtr<AKPCastleActor> Weak(this);
	Req->OnProcessRequestComplete().BindLambda([Weak](FHttpRequestPtr R, FHttpResponsePtr S, bool bOk)
	{
		if (!Weak.IsValid()) { return; }
		Weak->bRealmInFlight = false;
		TSharedPtr<FJsonObject> Obj;
		if (bOk && S.IsValid() && S->GetResponseCode() == 200
			&& FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(S->GetContentAsString()), Obj) && Obj.IsValid())
		{
			Weak->ApplyRealm(Obj);
		}
	});
	Req->ProcessRequest();
}

void AKPCastleActor::ApplyRealm(const TSharedPtr<FJsonObject>& Realm)
{
	const TArray<TSharedPtr<FJsonValue>>* List = nullptr;
	if (!Realm->TryGetArrayField(TEXT("sites"), List)) { return; }
	Sites.Reset();
	FString Signature;
	for (const TSharedPtr<FJsonValue>& V : *List)
	{
		const TSharedPtr<FJsonObject>* O = nullptr;
		FKPSite S;
		if (!V->TryGetObject(O) || !(*O)->TryGetStringField(TEXT("id"), S.Id)) { continue; }
		double X = 0, Y = 0, Level = 1, Power = 0, Loot = 0, Travel = 0;
		(*O)->TryGetStringField(TEXT("kind"), S.Kind); (*O)->TryGetStringField(TEXT("name"), S.Name); (*O)->TryGetStringField(TEXT("res"), S.Res);
		(*O)->TryGetNumberField(TEXT("x"), X); (*O)->TryGetNumberField(TEXT("y"), Y); (*O)->TryGetNumberField(TEXT("level"), Level);
		(*O)->TryGetNumberField(TEXT("power"), Power); (*O)->TryGetNumberField(TEXT("lootValue"), Loot); (*O)->TryGetNumberField(TEXT("travelSeconds"), Travel);
		(*O)->TryGetBoolField(TEXT("mine"), S.bMine);
		S.X = (int32)X; S.Y = (int32)Y; S.Level = (int32)Level; S.Power = (int32)Power; S.Loot = (int32)Loot; S.Travel = (int32)Travel;
		Signature += FString::Printf(TEXT("%s:%d:%d:%d;"), *S.Id, S.X, S.Y, S.Level);
		Sites.Add(S);
	}
	// походы и последнее донесение — в верхнюю надпись
	RealmLine.Reset();
	for (FKPMarch& M : Squads) { for (TWeakObjectPtr<UStaticMeshComponent>& B : M.Bodies) { if (B.IsValid()) { B->DestroyComponent(); } } }
	Squads.Reset();
	const FKPSite* Home = Sites.FindByPredicate([](const FKPSite& S) { return S.bMine; });
	const TArray<TSharedPtr<FJsonValue>>* Marches = nullptr;
	if (Realm->TryGetArrayField(TEXT("marches"), Marches) && Marches->Num() > 0)
	{
		RealmLine = TEXT("Походы:");
		for (const TSharedPtr<FJsonValue>& V : *Marches)
		{
			const TSharedPtr<FJsonObject>* O = nullptr;
			if (!V->TryGetObject(O)) { continue; }
			FString Phase; double Left = 0;
			(*O)->TryGetStringField(TEXT("phase"), Phase); (*O)->TryGetNumberField(TEXT("secondsLeft"), Left);
			FString Target, Kind; double Total = 1;
			(*O)->TryGetStringField(TEXT("target"), Target); (*O)->TryGetStringField(TEXT("kind"), Kind); (*O)->TryGetNumberField(TEXT("totalSeconds"), Total);
			const FKPSite* Goal = FindSite(Target);
			if (Home && Goal)
			{
				// отряд на карте: идёт от замка к цели, стоит у цели или возвращается
				FKPMarch M;
				M.bScout = Kind == TEXT("scout");
				const bool bBack = Phase == TEXT("back");
				M.From = bBack ? SitePos(Goal->X, Goal->Y) : SitePos(Home->X, Home->Y);
				M.To = bBack ? SitePos(Home->X, Home->Y) : SitePos(Goal->X, Goal->Y);
				Total = FMath::Max(1.0, Total);
				M.Frac = Phase == TEXT("work") ? 0.92f : FMath::Clamp(1.f - (float)(Left / Total), 0.f, 1.f);
				M.Rate = Phase == TEXT("work") ? 0.f : 1.f / (float)Total;
				const FString SavedOwner = PartOwnerId;
				PartOwnerId.Reset();
				PartTag = TEXT("march");
				const int32 N = M.bScout ? 1 : 4;
				for (int32 i = 0; i < N; ++i)
				{
					UStaticMeshComponent* C = Part(CylMesh, M.From, FVector(70, 70, 170), TEXT("gold"));
					C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
					M.Bodies.Add(C);
				}
				UStaticMeshComponent* Flag = Part(CubeMesh, M.From, FVector(10, 110, 70), M.bScout ? TEXT("plaster") : TEXT("gold"));
				Flag->SetCollisionEnabled(ECollisionEnabled::NoCollision);
				M.Bodies.Add(Flag);
				PartTag = NAME_None;
				PartOwnerId = SavedOwner;
				Squads.Add(M);
			}
			RealmLine += FString::Printf(TEXT(" %s, ещё %d с;"), Phase == TEXT("out") ? TEXT("идёт к цели") : Phase == TEXT("work") ? TEXT("на месте") : TEXT("возвращается"), (int32)Left);
		}
	}
	const TArray<TSharedPtr<FJsonValue>>* Reports = nullptr;
	if (Realm->TryGetArrayField(TEXT("reports"), Reports) && Reports->Num() > 0)
	{
		const TSharedPtr<FJsonObject>* O = nullptr;
		FString ReportText;
		// свежее донесение может стоять первым или последним: берём то, у которого меньше secondsAgo, иначе последнее
		if (Reports->Last()->TryGetObject(O) && (*O)->TryGetStringField(TEXT("text"), ReportText))
		{
			double AgoLast = 0, AgoFirst = 0;
			const TSharedPtr<FJsonObject>* First = nullptr;
			FString FirstText;
			if ((*O)->TryGetNumberField(TEXT("secondsAgo"), AgoLast) && (*Reports)[0]->TryGetObject(First)
				&& (*First)->TryGetNumberField(TEXT("secondsAgo"), AgoFirst) && AgoFirst < AgoLast && (*First)->TryGetStringField(TEXT("text"), FirstText))
			{
				ReportText = FirstText;
			}
			RealmLine += FString::Printf(TEXT("%sДонесение: %s"), RealmLine.IsEmpty() ? TEXT("") : TEXT("\n"), *ReportText);
		}
	}
	MarchTick();
	if (Squads.Num() > 0 && !GetWorldTimerManager().IsTimerActive(MarchTimer))
	{
		GetWorldTimerManager().SetTimer(MarchTimer, this, &AKPCastleActor::MarchTick, 0.05f, true);
	}
	if (Signature != RealmSignature)
	{
		RealmSignature = Signature;
		if (!bRealmBuilt) { bRealmBuilt = true; BuildRealmLand(); }
		RebuildRealm();
		if (bMapMode) { RefreshPanel(); }
	}
}

void AKPCastleActor::MarchTick()
{
	if (Squads.Num() == 0) { GetWorldTimerManager().ClearTimer(MarchTimer); return; }
	for (FKPMarch& M : Squads)
	{
		M.Frac = FMath::Clamp(M.Frac + M.Rate * 0.05f, 0.f, 1.f);
		const FVector P = FMath::Lerp(M.From, M.To, M.Frac);
		const FVector Dir = (M.To - M.From).GetSafeNormal2D();
		const FVector Side(-Dir.Y, Dir.X, 0);
		for (int32 i = 0; i < M.Bodies.Num(); ++i)
		{
			if (!M.Bodies[i].IsValid()) { continue; }
			const bool bFlag = i == M.Bodies.Num() - 1;
			const FVector Off = bFlag ? FVector(0, 0, 260) : Dir * (-(i / 2) * 110.f) + Side * ((i % 2) * 110.f - 55.f) + FVector(0, 0, 85);
			M.Bodies[i]->SetRelativeLocation(P + Off);
		}
	}
}

void AKPCastleActor::BuildRealmLand()
{
	// Земля карты и её украшение: трава, рощи, камни. Один раз за запуск.
	UStaticMesh* Plane = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Plane.Plane"));
	UMaterialInterface* Grass = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/Materials/M_Grass.M_Grass"));
	for (int32 i = -2; i <= 2 && Plane; ++i)
	{
		for (int32 j = -2; j <= 2; ++j)
		{
			UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
			C->SetMobility(EComponentMobility::Movable);
			C->SetStaticMesh(Plane);
			C->SetupAttachment(GetRootComponent());
			C->SetRelativeLocation(MapOrigin + FVector(i * 12000.f, j * 12000.f, 0.f));
			C->SetRelativeScale3D(FVector(120.f, 120.f, 1.f));
			if (Grass) { C->SetMaterial(0, Grass); }
			C->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
			C->SetCollisionResponseToAllChannels(ECR_Block);
			C->ComponentTags.Add(TEXT("realmland"));
			C->RegisterComponent();
		}
	}
	TArray<FVector> Keep;
	for (const FKPSite& S : Sites)
	{
		const FVector P = SitePos(S.X, S.Y) - MapOrigin;
		Keep.Add(FVector(P.X, P.Y, 650.f));
	}
	const float Half = 44 * MapCell;            // край клеток карты
	UMaterialInterface* Water = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/Materials/M_Water.M_Water"));
	UMaterialInterface* Sand = LoadObject<UMaterialInterface>(nullptr, TEXT("/Game/Materials/M_Sand.M_Sand"));
	if (!CylMesh) { Rebuild(); }
	auto Flat = [this](UStaticMesh* Mesh, const FVector& Center, const FVector& Size, float Yaw, UMaterialInterface* Mat)
	{
		UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
		C->SetMobility(EComponentMobility::Movable);
		C->SetStaticMesh(Mesh);
		C->SetupAttachment(GetRootComponent());
		C->SetRelativeLocation(MapOrigin + Center);
		C->SetRelativeRotation(FRotator(0, Yaw, 0));
		C->SetRelativeScale3D(Size / 100.f);
		if (Mat) { C->SetMaterial(0, Mat); }
		C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		C->SetCastShadow(false);
		C->ComponentTags.Add(TEXT("realmland"));
		C->RegisterComponent();
	};
	FRandomStream Rnd(21);

	// Море на юге (ближний к игроку край): вода, изрезанный берег с пляжем, остров.
	if (Plane && Water)
	{
		Flat(Plane, FVector(Half + 400.f + 20000.f, 0, 3), FVector(40000, 90000, 100), 0, Water);
		for (float Y = -30000.f; Y <= 30000.f; Y += 900.f)
		{
			const float R = Rnd.FRandRange(900.f, 2100.f);
			const float X = Half + 300.f + 500.f * FMath::Sin(Y / 2600.f) + Rnd.FRandRange(-300.f, 300.f);
			Flat(CylMesh, FVector(X - R * 0.55f, Y, 4), FVector((R + 260) * 2, (R + 260) * 2, 2), 0, Sand);
			Flat(CylMesh, FVector(X - R * 0.7f, Y, 5), FVector(R * 2, R * 2, 2), 0, Grass);
		}
		const FVector Isle(Half + 5200.f, 2600.f, 0);
		Flat(CylMesh, Isle + FVector(0, 0, 4), FVector(3900, 4700, 2), 20, Sand);
		Flat(CylMesh, Isle + FVector(0, 0, 5), FVector(3300, 4100, 2), 20, Grass);
		PartTag = TEXT("realmland");
		for (int32 i = 0; i < 7; ++i)
		{
			const FVector D = FRotator(0, i * 51.f, 0).RotateVector(FVector(1500, 0, 0));
			Model(TEXT("rock"), MapOrigin.X + Isle.X + D.X, MapOrigin.Y + Isle.Y + D.Y * 1.2f, -20, FVector(Rnd.FRandRange(2.5f, 5.f)), i * 77.f);
		}
		Model(TEXT("tower"), MapOrigin.X + Isle.X, MapOrigin.Y + Isle.Y, 0, FVector(0.9f, 0.9f, 1.2f));
		PartTag = NAME_None;
	}

	// Река: с северного леса через равнину к морю. Русло выбираем так, чтобы не задеть объекты карты.
	float BestY0 = 0, BestPhase = 0, BestClear = -1;
	auto RiverY = [](float X, float Y0, float Phase) { return Y0 + 2300.f * FMath::Sin(X / 4200.f + Phase) + 700.f * FMath::Sin(X / 1500.f + Phase * 2.3f); };
	for (int32 Try = 0; Try < 60; ++Try)
	{
		const float Y0 = Rnd.FRandRange(-5500.f, 5500.f), Phase = Rnd.FRandRange(0.f, 6.28f);
		float Clear = 1e9f;
		for (const FVector& K : Keep)
		{
			for (float X = -Half; X <= Half; X += 300.f) { Clear = FMath::Min(Clear, FVector2D::Distance(FVector2D(K.X, K.Y), FVector2D(X, RiverY(X, Y0, Phase)))); }
		}
		if (Clear > BestClear) { BestClear = Clear; BestY0 = Y0; BestPhase = Phase; }
	}
	if (Water)
	{
		const float Step = 380.f;
		for (float X = -Half - 9000.f; X < Half + 900.f; X += Step)
		{
			const float Y1 = RiverY(X, BestY0, BestPhase), Y2 = RiverY(X + Step, BestY0, BestPhase);
			const float Yaw = FMath::RadiansToDegrees(FMath::Atan2(Y2 - Y1, Step));
			const float Len = FMath::Sqrt(Step * Step + (Y2 - Y1) * (Y2 - Y1)) + 160.f;
			const float W = 360.f + 90.f * FMath::Sin(X / 900.f) + (X > Half - 2500.f ? (X - Half + 2500.f) * 0.18f : 0.f); // к устью шире
			const FVector Mid(X + Step / 2, (Y1 + Y2) / 2, 0);
			Flat(CubeMesh, Mid + FVector(0, 0, 1.5f), FVector(Len, W + 220.f, 3), Yaw, Sand);
			Flat(CubeMesh, Mid + FVector(0, 0, 2.5f), FVector(Len, W, 4), Yaw, Water);
			Keep.Add(FVector(Mid.X, Mid.Y, W / 2 + 330.f));
		}
	}

	// Горы на востоке: гряда скал, дальние выше и со снегом.
	PartTag = TEXT("realmland");
	for (int32 Row = 0; Row < 4; ++Row)
	{
		for (float X = -Half - 6000.f; X < Half - 500.f; X += Rnd.FRandRange(1500.f, 2600.f) * (1.f + Row * 0.25f))
		{
			const float Y = Half + 900.f + Row * 2600.f + Rnd.FRandRange(-700.f, 700.f);
			const float K = (9.f + Row * 9.f) * Rnd.FRandRange(0.8f, 1.25f);
			const float Tall = Rnd.FRandRange(1.5f, 2.4f) + Row * 0.35f;
			Model(TEXT("rock"), MapOrigin.X + X, MapOrigin.Y + Y, -K * 12.f, FVector(K, K, K * Tall), Rnd.FRandRange(0.f, 360.f));
			if (Row >= 2)
			{
				const float Peak = K * Tall * 118.f;
				Part(ConeMesh, FVector(MapOrigin.X + X, MapOrigin.Y + Y, Peak * 0.62f), FVector(K * 95.f, K * 95.f, Peak * 0.42f), TEXT("snow"));
			}
		}
	}
	PartTag = NAME_None;
	const FVector2D LimMin(-Half - 9000.f, -30000.f), LimMax(Half - 300.f, Half + 300.f);
	auto Scatter = [this, &Keep, LimMin, LimMax](const TArray<FString>& Paths, int32 Count, float SMin, float SMax, int32 Seed, float Patch, float Noise, bool bShadow, int32 CullA, int32 CullB, const FVector& RectC = FVector::ZeroVector, const FVector& RectS = FVector::ZeroVector)
	{
		AKPMeadowActor* A = GetWorld()->SpawnActor<AKPMeadowActor>(AKPMeadowActor::StaticClass(), GetActorTransform().TransformPosition(MapOrigin), FRotator::ZeroRotator);
		if (!A) { return; }
		for (const FString& Path : Paths)
		{
			if (UStaticMesh* M = LoadObject<UStaticMesh>(nullptr, *Path, nullptr, LOAD_NoWarn | LOAD_Quiet)) { A->Meshes.Add(M); }
		}
		A->Count = Count; A->Inner = 0.f; A->Outer = 46 * MapCell * 1.3f; A->MinScale = SMin; A->MaxScale = SMax;
		A->Seed = Seed; A->Patchiness = Patch; A->NoiseScale = Noise; A->bShadows = bShadow;
		A->CullStart = CullA; A->CullEnd = CullB; A->Keepouts = Keep;
		A->LimitMin = LimMin; A->LimitMax = LimMax;
		A->RectCenter = RectC; A->RectSize = RectS;
		A->Rebuild();
	};
	const FString SpruceDir = TEXT("/Game/PN_interactiveSpruceForest/Meshes/");
	TArray<FString> Spruces;
	for (int32 i = 1; i <= 3; ++i) { Spruces.Add(FString::Printf(TEXT("%sfull/low/spruce_full_0%d_low.spruce_full_0%d_low"), *SpruceDir, i, i)); }
	for (int32 i = 1; i <= 4; ++i) { Spruces.Add(FString::Printf(TEXT("%shalf/low/spruce_half_0%d_low.spruce_half_0%d_low"), *SpruceDir, i, i)); }
	Scatter(Spruces, 5200, 0.32f, 0.55f, 11, 0.9f, 3600.f, true, 0, 0);
	const FString GrassDir = TEXT("/Game/PN_GrassLibrary/Meshes/grassMesh/");
	TArray<FString> Grasses;
	for (const TCHAR* N : { TEXT("lowGrass_04_01_SM"), TEXT("lowGrass_09_01_SM"), TEXT("lowGrass_08_01_SM"), TEXT("grass_09_03_mesh"), TEXT("grass_12_11_mesh") })
	{
		Grasses.Add(FString::Printf(TEXT("%s%s.%s"), *GrassDir, N, N));
	}
	Scatter(Grasses, 12000, 2.2f, 3.8f, 12, 0.6f, 900.f, false, 4200, 6500);
	Scatter({ TEXT("/Game/Models/rock/rock/StaticMeshes/rock.rock") }, 160, 0.7f, 1.9f, 13, 0.99f, 2500.f, true, 0, 0);
	// сплошной лес на севере, за краем клеток
	Scatter(Spruces, 2600, 0.4f, 0.75f, 14, 0.f, 3000.f, true, 0, 0, FVector(-Half - 4300.f, -2000.f, 0), FVector(7600.f, 34000.f, 0));
}

void AKPCastleActor::RebuildRealm()
{
	TArray<UStaticMeshComponent*> Old;
	GetComponents<UStaticMeshComponent>(Old);
	for (UStaticMeshComponent* C : Old)
	{
		if (C->ComponentHasTag(TEXT("realm"))) { PartOwners.Remove(C); C->DestroyComponent(); }
	}
	TArray<UTextRenderComponent*> OldText;
	GetComponents<UTextRenderComponent>(OldText);
	for (UTextRenderComponent* C : OldText) { C->DestroyComponent(); }
	if (!CubeMesh) { Rebuild(); }

	PartTag = TEXT("realm");
	for (const FKPSite& S : Sites)
	{
		PartOwnerId = TEXT("site:") + S.Id;
		const FVector P = SitePos(S.X, S.Y);
		const float K = 1.f + 0.05f * FMath::Clamp(S.Level - 1, 0, 9);
		float Top = 300.f;
		if (S.Kind == TEXT("castle"))
		{
			// замок игрока: терем за частоколом, над своим золотой стяг
			Model(TEXT("keep"), P.X, P.Y, 0, FVector(0.42f * K));
			for (int32 i = 0; i < 4; ++i)
			{
				const float A = i * 90.f;
				const FVector D = FRotator(0, A, 0).RotateVector(FVector(330, 0, 0));
				Model(TEXT("wall"), P.X + D.X, P.Y + D.Y, 0, FVector(0.5f, 1.3f, 0.5f), A);
				const FVector Corner = FRotator(0, A + 45.f, 0).RotateVector(FVector(466, 0, 0));
				Model(TEXT("tower"), P.X + Corner.X, P.Y + Corner.Y, 0, FVector(0.4f));
			}
			Cyl(P.X, P.Y, 0, 12, 620, TEXT("wood"));
			Box(P.X, P.Y + 60, 520, 8, 120, 80, S.bMine ? TEXT("gold") : TEXT("flag"));
			Top = 640.f;
		}
		else if (S.Kind == TEXT("camp"))
		{
			// лагерь разбойников: шатры вокруг костра, частокол из кольев
			for (int32 i = 0; i < 3 + S.Level / 3; ++i)
			{
				const FVector D = FRotator(0, i * 97.f, 0).RotateVector(FVector(150 + 25 * (i % 2), 0, 0));
				Cone(P.X + D.X, P.Y + D.Y, 0, 150, 170, TEXT("thatch"));
			}
			Cyl(P.X, P.Y, 0, 60, 14, TEXT("stone_dark"));
			Cone(P.X, P.Y, 14, 36, 50, TEXT("flag"));
			for (int32 i = 0; i < 14; ++i)
			{
				const FVector D = FRotator(0, i * 360.f / 14, 0).RotateVector(FVector(300, 0, 0));
				Cone(P.X + D.X, P.Y + D.Y, 0, 26, 120, TEXT("wood"));
			}
			Top = 220.f;
		}
		else if (S.Kind == TEXT("fort"))
		{
			// крепость разбойников: высокая башня за стеной с угловыми башнями
			Model(TEXT("tower"), P.X, P.Y, 0, FVector(0.85f * K, 0.85f * K, 1.1f * K));
			for (int32 i = 0; i < 4; ++i)
			{
				const float A = i * 90.f;
				const FVector D = FRotator(0, A, 0).RotateVector(FVector(380, 0, 0));
				Model(TEXT("wall"), P.X + D.X, P.Y + D.Y, 0, FVector(0.6f, 1.5f, 0.6f), A);
				const FVector Corner = FRotator(0, A + 45.f, 0).RotateVector(FVector(537, 0, 0));
				Model(TEXT("tower"), P.X + Corner.X, P.Y + Corner.Y, 0, FVector(0.5f));
			}
			Cyl(P.X + 200, P.Y, 0, 12, 700, TEXT("wood"));
			Box(P.X + 200, P.Y + 60, 600, 8, 120, 80, TEXT("log_dark"));
			Top = 760.f;
		}
		else
		{
			// месторождение: по виду ресурса
			const TCHAR* M = S.Res == TEXT("wood") ? TEXT("lumber") : S.Res == TEXT("stone") ? TEXT("quarry") : S.Res == TEXT("grain") || S.Res == TEXT("bread") ? TEXT("farm") : TEXT("silvermine");
			if (!Model(M, P.X, P.Y, 0, FVector(0.75f * K))) { Box(P.X, P.Y, 0, 200, 200, 120, TEXT("stone")); }
			Top = 320.f;
		}
		if (S.Id == SelectedSite) { SelectionFrame(P.X, P.Y, 620); }
		// уровень над объектом: цифра, повёрнутая к камере
		UTextRenderComponent* T = NewObject<UTextRenderComponent>(this);
		T->SetupAttachment(GetRootComponent());
		T->SetRelativeLocation(FVector(P.X, P.Y, Top + 90.f));
		T->SetRelativeRotation(FRotator(40.f, 332.f, 0.f));
		T->SetText(FText::AsNumber(S.Level));
		T->SetWorldSize(190.f);
		T->SetHorizontalAlignment(EHTA_Center);
		T->SetTextRenderColor(S.Kind == TEXT("castle") ? FColor(255, 215, 90) : S.Kind == TEXT("deposit") ? FColor(170, 220, 255) : FColor(255, 110, 90));
		T->SetCastShadow(false);
		T->RegisterComponent();
	}
	PartOwnerId.Reset();
	PartTag = NAME_None;
}

void AKPCastleActor::SendTrain(const FString& Unit, int32 Count)
{
	OrderUnit = Unit;
	OrderCount = Count;
	UE_LOG(LogKP, Display, TEXT("KP_ORDER train %s %d"), *Unit, Count);
	SendOrder(TEXT("train"), FString());
}

// ---------------------------------------------------------------- бой
// Сервер присылает запись: кто где стоял и что делал на каждом шаге. Клиент её только проигрывает.

FVector AKPCastleActor::LandPos(double X, double Y) const
{
	const float OX = -GridHeight * CellSize / 2 + CellSize / 2;
	const float OY = -GridWidth * CellSize / 2 + CellSize / 2;
	return FVector(OX + (LandFrom + Y) * CellSize, OY + (LandFrom + X) * CellSize, 0.f);
}

void AKPCastleActor::FetchReplay(const FString& BattleId)
{
	if (Token.IsEmpty()) { return; }
	TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Req = FHttpModule::Get().CreateRequest();
	Req->SetURL(ServerUrl + TEXT("/api/battle/") + BattleId + TEXT("/replay"));
	Req->SetVerb(TEXT("GET"));
	Req->SetHeader(TEXT("Authorization"), TEXT("Bearer ") + Token);
	Req->SetTimeout(8.f);
	TWeakObjectPtr<AKPCastleActor> Weak(this);
	Req->OnProcessRequestComplete().BindLambda([Weak](FHttpRequestPtr R, FHttpResponsePtr S, bool bOk)
	{
		TSharedPtr<FJsonObject> Obj;
		if (Weak.IsValid() && bOk && S.IsValid() && S->GetResponseCode() == 200
			&& FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(S->GetContentAsString()), Obj) && Obj.IsValid())
		{
			Weak->StartReplay(Obj);
		}
	});
	Req->ProcessRequest();
}

void AKPCastleActor::SendTrial()
{
	// Пробный штурм: сервер пускает на нынешнюю оборону войско ближайшей осады и отдаёт запись. В замке ничего не меняется.
	if (Token.IsEmpty() || !RaidArmy.IsValid()) { return; }
	TSharedRef<FJsonObject> Body = MakeShared<FJsonObject>();
	Body->SetObjectField(TEXT("attackers"), RaidArmy);
	if (!RaidSide.IsEmpty()) { Body->SetStringField(TEXT("side"), RaidSide); }
	FString Raw;
	FJsonSerializer::Serialize(Body, TJsonWriterFactory<>::Create(&Raw));
	TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Req = FHttpModule::Get().CreateRequest();
	Req->SetURL(ServerUrl + TEXT("/api/polygon"));
	Req->SetVerb(TEXT("POST"));
	Req->SetHeader(TEXT("Content-Type"), TEXT("application/json"));
	Req->SetHeader(TEXT("Authorization"), TEXT("Bearer ") + Token);
	Req->SetContentAsString(Raw);
	Req->SetTimeout(8.f);
	TWeakObjectPtr<AKPCastleActor> Weak(this);
	Req->OnProcessRequestComplete().BindLambda([Weak](FHttpRequestPtr R, FHttpResponsePtr S, bool bOk)
	{
		TSharedPtr<FJsonObject> Obj;
		if (!Weak.IsValid()) { return; }
		if (bOk && S.IsValid() && S->GetResponseCode() == 200
			&& FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(S->GetContentAsString()), Obj) && Obj.IsValid())
		{
			double Reach = 0;
			Obj->TryGetNumberField(TEXT("reach"), Reach);
			UE_LOG(LogKP, Display, TEXT("KP_TRIAL reach=%.2f"), Reach);
			Weak->StartReplay(Obj);
			Weak->bTrial = true;
			Weak->Notice = FString::Printf(TEXT("Пробный штурм, в замке ничего не меняется. Враг прошёл %d%% пути к цели"), FMath::RoundToInt32(Reach * 100));
			Weak->RefreshPanel();
		}
		else
		{
			Weak->Notice = TEXT("Пробный штурм не получился");
			Weak->RefreshPanel();
		}
	});
	Req->ProcessRequest();
}

void AKPCastleActor::ClearBattle()
{
	GetWorldTimerManager().ClearTimer(BattleTimer);
	for (TPair<int32, FKPFighter>& It : Fighters)
	{
		if (It.Value.Body.IsValid()) { It.Value.Body->DestroyComponent(); }
	}
	Fighters.Reset();
	BattleEvents.Reset();
	NextEvent = 0;
}

void AKPCastleActor::StartReplay(const TSharedPtr<FJsonObject>& Replay)
{
	ClearBattle();
	double Step = 0.5;
	Replay->TryGetNumberField(TEXT("stepSeconds"), Step);
	StepSeconds = FMath::Max(0.05f, (float)Step);
	const TArray<TSharedPtr<FJsonValue>>* UnitList = nullptr;
	const TArray<TSharedPtr<FJsonValue>>* Events = nullptr;
	if (!Replay->TryGetArrayField(TEXT("units"), UnitList) || !Replay->TryGetArrayField(TEXT("events"), Events)) { return; }
	const FString Saved = PartOwnerId;
	PartOwnerId.Reset();
	FVector Sum = FVector::ZeroVector;
	for (const TSharedPtr<FJsonValue>& V : *UnitList)
	{
		const TSharedPtr<FJsonObject>* O = nullptr;
		if (!V->TryGetObject(O)) { continue; }
		double Id = 0, X = 0, Y = 0;
		FString Team, Type;
		(*O)->TryGetNumberField(TEXT("id"), Id); (*O)->TryGetNumberField(TEXT("x"), X); (*O)->TryGetNumberField(TEXT("y"), Y);
		(*O)->TryGetStringField(TEXT("team"), Team); (*O)->TryGetStringField(TEXT("type"), Type);
		FKPFighter F;
		F.bAttacker = Team == TEXT("a");
		F.Pos = F.To = LandPos(X, Y);
		// враги красные, свои золотые; всадник крупнее, таран — брус, лучник тоньше
		const TCHAR* Mat = F.bAttacker ? TEXT("flag") : TEXT("gold");
		FVector Size(60, 60, 150);
		UStaticMesh* Mesh = CylMesh;
		if (Type == TEXT("knight")) { Size = FVector(90, 90, 200); }
		else if (Type == TEXT("archer")) { Size = FVector(45, 45, 150); }
		else if (Type == TEXT("ram")) { Size = FVector(220, 90, 90); Mesh = CubeMesh; }
		UStaticMeshComponent* C = Part(Mesh, F.Pos, Size, Mat);
		C->ComponentTags.Add(TEXT("battle"));
		C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		F.Body = C;
		Fighters.Add((int32)Id, F);
		Sum += F.Pos;
	}
	PartOwnerId = Saved;
	BattleEvents = *Events;
	BattleTime = 0;
	BattleEndHold = 0;
	UE_LOG(LogKP, Display, TEXT("KP_BATTLE start units=%d events=%d"), Fighters.Num(), BattleEvents.Num());
	if (Fighters.Num() > 0)
	{
		Focus = Sum / Fighters.Num();
		Zoom = FMath::Max(Zoom, 3600.f);
		UpdateCamera();
	}
	Notice = TEXT("Идёт бой. Красные враги, золотые наши");
	RefreshPanel();
	GetWorldTimerManager().SetTimer(BattleTimer, this, &AKPCastleActor::BattleTick, 0.03f, true);
}

void AKPCastleActor::BattleTick()
{
	const float Dt = 0.03f;
	BattleTime += Dt;
	const float PlayStep = StepSeconds / 2.f; // показываем вдвое быстрее, чем шло на сервере
	const int32 NowStep = FMath::FloorToInt32(BattleTime / PlayStep);
	while (NextEvent < BattleEvents.Num())
	{
		const TArray<TSharedPtr<FJsonValue>>* E = nullptr;
		if (!BattleEvents[NextEvent]->TryGetArray(E) || E->Num() < 5) { ++NextEvent; continue; }
		if ((int32)(*E)[1]->AsNumber() > NowStep) { break; }
		const FString Kind = (*E)[0]->AsString();
		if (Kind == TEXT("move"))
		{
			if (FKPFighter* F = Fighters.Find((int32)(*E)[2]->AsNumber()))
			{
				F->To = LandPos((*E)[3]->AsNumber(), (*E)[4]->AsNumber());
				F->Speed = FVector::Dist(F->Pos, F->To) / PlayStep;
			}
		}
		else if (Kind == TEXT("hit") && (*E)[3]->Type == EJson::Number && (*E)[4]->AsNumber() <= 0)
		{
			// воин пал
			if (FKPFighter* F = Fighters.Find((int32)(*E)[3]->AsNumber()))
			{
				F->bDead = true;
				if (F->Body.IsValid()) { F->Body->DestroyComponent(); }
			}
		}
		++NextEvent;
	}
	for (TPair<int32, FKPFighter>& It : Fighters)
	{
		FKPFighter& F = It.Value;
		if (F.bDead || !F.Body.IsValid() || F.Pos.Equals(F.To, 0.5f)) { continue; }
		F.Pos = FMath::VInterpConstantTo(F.Pos, F.To, Dt, F.Speed);
		FVector L = F.Body->GetRelativeLocation();
		F.Body->SetRelativeLocation(FVector(F.Pos.X, F.Pos.Y, L.Z));
	}
	if (NextEvent >= BattleEvents.Num())
	{
		BattleEndHold += Dt;
		if (BattleEndHold > 3.f)
		{
			UE_LOG(LogKP, Display, TEXT("KP_BATTLE end"));
			ClearBattle();
			if (!bTrial) { Notice = LastBattleLine; }
			bTrial = false;
			RefreshPanel();
		}
	}
}

void AKPCastleActor::OnOrder(FHttpRequestPtr Req, FHttpResponsePtr Res, bool bOk)
{
	TSharedPtr<FJsonObject> Obj;
	if (!bOk || !Res.IsValid()
		|| !FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Res->GetContentAsString()), Obj) || !Obj.IsValid())
	{
		Notice = TEXT("Сервер не ответил, приказ не выполнен");
		RefreshPanel();
		return;
	}
	Notice.Reset();
	Obj->TryGetStringField(TEXT("error"), Notice); // отказ сервера показываем его же словами
	UE_LOG(LogKP, Display, TEXT("KP_ORDER_RESULT %d %s"), Res->GetResponseCode(), *Notice);
	if (Notice.IsEmpty() && SelCellX >= 0)
	{
		// постройку заложили: клетка больше не свободна, снимаем выбор
		SelCellX = SelCellY = -1;
		ShownSignature.Reset();
	}
	const TSharedPtr<FJsonObject>* Castle = nullptr;
	if (Obj->TryGetObjectField(TEXT("castle"), Castle))
	{
		ApplyCastle(*Castle);
	}
	else
	{
		RefreshPanel();
	}
}
